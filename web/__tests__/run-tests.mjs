/**
 * Test entrypoint for the web console.
 *
 * Node's built-in runner only auto-discovers *.{js,cjs,mjs} test files, so the
 * previous "node --test" invocation reported 0 tests and the gate passed
 * vacuously. This entrypoint discovers the TypeScript suites explicitly and
 * hands them to the same runner, so a missing/broken suite fails the gate.
 *
 * Usage: node --import ./__tests__/tsExtensions.mjs __tests__/run-tests.mjs
 */
import { readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from 'node:test'
import { spec } from 'node:test/reporters'

const here = dirname(fileURLToPath(import.meta.url))
const files = readdirSync(here)
  .filter((name) => name.endsWith('.test.ts') || name.endsWith('.test.tsx'))
  .map((name) => join(here, name))
  .sort()

if (files.length === 0) {
  console.error('No web test files found in __tests__/ - refusing to pass an empty suite.')
  process.exit(1)
}

console.log(`Running ${files.length} web test file(s):`)
for (const file of files) console.log(`  ${relative(process.cwd(), file)}`)

const stream = run({ files, concurrency: false })
stream.compose(spec).pipe(process.stdout)

let failures = 0
stream.on('test:fail', () => {
  failures += 1
})
stream.on('end', () => {
  process.exitCode = failures > 0 ? 1 : 0
})
