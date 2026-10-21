/**
 * Shared helpers for the Barkat core-product runtime batch.
 * All browser actions go through the real UI; DB state is verified through
 `docker exec barkat-pg psql` against the real PostgreSQL instance.
 */
import { Page, expect } from '@playwright/test'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'

export const BASE = 'http://localhost:3003'
export const API = 'http://localhost:3002'
export const ADMIN = { email: 'admin@barkat.local', password: 'Admin@123' }
export const RT_PROJECT = 'Runtime Acceptance Project'
export const RT_FY = '2026-27'

export const ART_DIR = path.resolve(__dirname, '..', 'e2e-artifacts')
export function ensureArtDir(): string {
  fs.mkdirSync(ART_DIR, { recursive: true })
  return ART_DIR
}
export function saveBuf(name: string, buf: Buffer | Uint8Array): string {
  ensureArtDir()
  const file = path.join(ART_DIR, name)
  fs.writeFileSync(file, buf)
  return file
}

export async function login(page: Page): Promise<void> {
  await page.goto(`${BASE}/login`)
  await page.fill('#login_email', ADMIN.email)
  await page.fill('#login_password', ADMIN.password)
  await page.click('button:has-text("Sign In")')
  await page.waitForURL(`${BASE}/`, { timeout: 25000 })
}

export function getToken(page: Page): Promise<string | null> {
  return page.evaluate(() => localStorage.getItem('barkat_access_token'))
}

/** Authenticated API call made from the page (real Authorization header). */
export async function api(
  page: Page,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path_: string,
  body?: unknown
): Promise<{ status: number; body: string }> {
  return page.evaluate(
    async ({ method, path_, body, token }) => {
      const res = await fetch(`http://localhost:3002${path_}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: res.status, body: await res.text() }
    },
    { method, path_: path_, body, token: await getToken(page) }
  )
}

export function apiJson<T = unknown>(data: { body: string }): T {
  return JSON.parse(data.body) as T
}

/** Raw SQL against the real PostgreSQL container; row-separated, pipe-delimited, trimmed. */
export function psql(sql: string): string {
  return execFileSync(
    'docker',
    ['exec', 'barkat-pg', 'psql', '-U', 'postgres', '-d', 'barkat_test', '-t', '-A', '-F', '|', '-c', sql],
    { encoding: 'utf8' }
  ).trim()
}
export function dbScalar(sql: string): string | null {
  const out = psql(sql)
  return out === '' ? null : out.split('\n')[0]
}

export async function setWorkingProject(page: Page, projectId: number): Promise<void> {
  await page.evaluate((id) => localStorage.setItem('barkat-working-project', String(id)), projectId)
  await page.reload()
  await page.waitForLoadState('load')
}

/** Download a byte artifact through the browser context with the session token. */
export async function download(page: Page, url: string, name: string): Promise<{ status: number; size: number; path: string; buf: Buffer }> {
  const token = await getToken(page)
  const res = await page.context().request.get(`http://localhost:3002${url}`, {
    headers: { Authorization: `Bearer ${token ?? ''}` },
  })
  const buf = await res.body()
  const file = saveBuf(name, buf)
  return { status: res.status(), size: buf.length, path: file, buf }
}

export function isPdfMagic(buf: Buffer): boolean {
  return buf.subarray(0, 5).toString('binary') === '%PDF-'
}
export function isZipMagic(buf: Buffer): boolean {
  return buf.subarray(0, 2).toString('binary') === 'PK'
}

export { expect }
