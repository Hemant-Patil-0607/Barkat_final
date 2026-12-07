/**
 * Jest projects.
 *
 * - "node": the Electron main-process suite (node environment).
 * - "jsdom": renderer/preload tests that need a DOM (window, document).
 *
 * Renderer tests previously ran under the node environment and failed with
 * "window is not defined"; they now get the environment they actually need
 * instead of being excluded from the run.
 */
const shared = {
  preset: 'ts-jest',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts', '**/__tests__/**/*.test.tsx'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: 'tsconfig.node.json' }]
  },
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
  testTimeout: 10000
}

module.exports = {
  collectCoverageFrom: [
    'src/**/*.ts',
    'src/**/*.tsx',
    '!src/**/*.d.ts',
    '!src/__tests__/**',
    '!src/main/index.ts'
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov', 'html'],
  projects: [
    {
      ...shared,
      displayName: 'node',
      testEnvironment: 'node',
      setupFilesAfterEnv: ['<rootDir>/src/__tests__/setup.ts'],
      testPathIgnorePatterns: ['<rootDir>/src/__tests__/integration/renderer-api\\.integration\\.test\\.ts$']
    },
    {
      ...shared,
      displayName: 'jsdom',
      testEnvironment: 'jsdom',
      setupFilesAfterEnv: ['<rootDir>/src/__tests__/setup.ts'],
      testMatch: ['**/__tests__/integration/renderer-api.integration.test.ts']
    }
  ]
}
