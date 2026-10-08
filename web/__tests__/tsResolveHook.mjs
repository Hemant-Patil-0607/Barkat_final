/**
 * Test-only ESM resolve hook for the Node built-in test runner.
 *
 * Lets frontend tests import the app's TypeScript modules with the same
 * extensionless specifiers the bundler resolves (e.g. `./apiClient`).
 * Never bundled by Next — only used by `node --test`.
 */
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
