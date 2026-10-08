/**
 * Registers the ts-resolve hook for `node --test`.
 * Usage: node --test --import ./__tests__/tsExtensions.mjs
 */
import { register } from 'node:module'

register('./tsResolveHook.mjs', import.meta.url)
