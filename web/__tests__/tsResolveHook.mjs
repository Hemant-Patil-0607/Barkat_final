/**
 * Test-only ESM hooks for the Node built-in test runner.
 *
 * - resolve(): lets frontend tests import the app's TypeScript modules with the
 *   same extensionless specifiers the bundler resolves (e.g. `./apiClient`).
 * - load(): transpiles `.ts`/`.tsx` on the fly (Node cannot execute TS by
 *   itself on Node 20), so the suites actually run instead of being skipped.
 *
 * Never bundled by Next — only used by the web test entrypoint.
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

export async function resolve(specifier, context, nextResolve) {
if (
specifier.startsWith('.') &&
!/\.[cm]?[jt]sx?$/i.test(specifier) &&
!specifier.endsWith('.json')
) {
try {
return await nextResolve(`${specifier}.ts`, context)
} catch {
// fall through to the default resolution
}
}
return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
if (/\.tsx?$/.test(url) && !url.includes('/node_modules/')) {
const fileName = fileURLToPath(url)
const source = await readFile(fileName, 'utf8')
const { outputText } = ts.transpileModule(source, {
fileName,
compilerOptions: {
module: ts.ModuleKind.ESNext,
target: ts.ScriptTarget.ES2022,
jsx: ts.JsxEmit.ReactJSX,
esModuleInterop: true,
verbatimModuleSyntax: false,
inlineSourceMap: true
}
})
return { format: 'module', source: outputText, shortCircuit: true }
}
return nextLoad(url, context)
}
