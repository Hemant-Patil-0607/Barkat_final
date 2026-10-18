/**
 * ZIP export service (UI-004 / C-3) — streaming, zero-temp-file archives.
 *
 * Replaces the desktop "export output folder" behavior: the browser receives a
 * server-generated archive of freshly rendered PDFs for exactly the records the
 * caller is authorized to see. Records are rendered and appended one at a time
 * so memory stays bounded by the largest single PDF, not the archive.
 *
 * Partial-failure contract: a record whose PDF cannot be rendered is *not*
 * silently omitted — it is listed in `_export-report.txt` inside the archive and
 * returned in the result object so the caller can warn the user. Records that
 * are missing entirely, unauthorized, or invalid are rejected before streaming
 * begins (proper HTTP status), never inside the archive.
 */
import type { Archiver as ArchiverInstance } from 'archiver'
import type { Response } from 'express'

type ArchiverFactory = (format: 'zip', options?: { zlib?: { level?: number } }) => ArchiverInstance

// @types/archiver@8 declares the Archiver class but not the callable factory the
// runtime module exports (`require('archiver')('zip', options)`). This documented
// cast keeps the exact runtime call while satisfying the type checker.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const archiver: ArchiverFactory = require('archiver')

/** Guard against unbounded request runtime; matches the desktop folder-export scale. */
export const MAX_ZIP_ENTRIES = 500

export interface ZipEntryFailure {
  name: string
  message: string
}

export interface ZipStreamResult {
  archived: number
  failures: ZipEntryFailure[]
}

/** Emit sink handed to the producer callback. */
export interface ZipSink {
  /** Append one entry. Names are sanitized and de-duplicated automatically. */
  add: (name: string, bytes: Uint8Array) => void
  /** Record a per-entry failure (reported in the in-archive manifest). */
  fail: (name: string, message: string) => void
}

/** Strip path separators / control chars and clamp length so entries cannot escape or collide. */
export function safeZipEntryName(name: string): string {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120)
  return cleaned || 'entry'
}

function uniqueName(name: string, used: Map<string, number>): string {
  const count = used.get(name) ?? 0
  used.set(name, count + 1)
  if (count === 0) return name
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  return `${base}_${count + 1}${ext}`
}

/**
 * Streams a ZIP to the HTTP response. Headers are flushed lazily by the
 * underlying socket, so nothing is sent before `produce` starts appending.
 */
export async function streamZip(
  res: Response,
  options: { zipName: string },
  produce: (sink: ZipSink) => Promise<void>
): Promise<ZipStreamResult> {
  const zipName = safeZipEntryName(options.zipName)
  const archive = archiver('zip', { zlib: { level: 6 } })

  const usedNames = new Map<string, number>()
  const failures: ZipEntryFailure[] = []
  let archived = 0

  res.setHeader('Content-Type', 'application/zip')
  res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`)
  res.setHeader('Cache-Control', 'no-store')

  const sink: ZipSink = {
    add: (name, bytes) => {
      if (archived + failures.length >= MAX_ZIP_ENTRIES) {
        failures.push({ name: safeZipEntryName(name), message: `Entry limit of ${MAX_ZIP_ENTRIES} reached; entry skipped.` })
        return
      }
      archive.append(Buffer.from(bytes), { name: uniqueName(safeZipEntryName(name), usedNames) })
      archived += 1
    },
    fail: (name, message) => {
      failures.push({ name: safeZipEntryName(name), message })
    },
  }

  archive.on('error', (err) => {
    // Surface archive-level failures to the client error path.
    throw err
  })

  archive.pipe(res)

  await produce(sink)

  if (failures.length > 0) {
    const lines = [
      'Export report',
      `Archived: ${archived}`,
      `Failed: ${failures.length}`,
      '',
      ...failures.map((f) => `- ${f.name}: ${f.message}`),
    ]
    archive.append(Buffer.from(lines.join('\n')), { name: '_export-report.txt' })
  }

  await archive.finalize()
  return { archived, failures }
}
