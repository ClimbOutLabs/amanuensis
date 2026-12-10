/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  ...(process.env.AMAN_WEEKLY_RESULTS && {
    reporters: ['default', '<rootDir>/../../scripts/weekly/jest-reporter.mjs'],
  }),
  transform: {
    '^.+\\.tsx?$': [
      '@swc/jest',
      {
        jsc: {
          parser: { syntax: 'typescript', decorators: true, dynamicImport: true },
          target: 'es2022',
        },
        module: { type: 'commonjs' },
      },
    ],
    // Vercel AI SDK and provider packages ship as ESM — compile them to CJS for Jest.
    '^.+\\.m?js$': [
      '@swc/jest',
      {
        jsc: {
          parser: { syntax: 'ecmascript', dynamicImport: true },
          target: 'es2022',
        },
        module: { type: 'commonjs' },
      },
    ],
  },
  // pnpm stores packages under node_modules/.pnpm/; AI SDK + transitive deps ship as ESM.
  transformIgnorePatterns: [],
  // A fixed place for compiled files, so CI can keep them between runs. Jest checks each file's content, so an old entry is never used for a changed file.
  cacheDirectory: '<rootDir>/node_modules/.cache/jest',
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    '^@truefoundry/trueforge-sdk$': '<rootDir>/../trueforge-sdk/src/index.ts',
    '^@truefoundry/trueforge-core/agent-session$': '<rootDir>/../trueforge-core/src/agent-session/index.ts',
    '^@truefoundry/trueforge-core/agent-session/(.*)$': '<rootDir>/../trueforge-core/src/agent-session/$1',
    '^@truefoundry/trueforge-core/request-reply$': '<rootDir>/../trueforge-core/src/request-reply/index.ts',
    '^@truefoundry/trueforge-core/request-reply/(.*)$': '<rootDir>/../trueforge-core/src/request-reply/$1',
    '^@truefoundry/trueforge-core/core$': '<rootDir>/../trueforge-core/src/core/index.ts',
    '^@truefoundry/trueforge-core/core/(.*)$': '<rootDir>/../trueforge-core/src/core/$1',
    '^@truefoundry/trueforge-core/schemas/(.*)$': '<rootDir>/../trueforge-core/src/schemas/$1',
  },
  testTimeout: 30_000,
  maxWorkers: '50%',
  roots: ['<rootDir>/tests/unit'],
  // Relative, not `<rootDir>`-anchored: jest's replacePathSepForGlob preserves backslash-escape
  // sequences when it converts a Windows path to a glob, so a checkout path with a dot-directory
  // segment (e.g. `.worktrees\claude-harness\...`) turns `\.` into a glob escape that never
  // matches the real path. The absolute pattern then silently matches zero files instead of
  // failing loudly. `roots` above already scopes discovery, so a `**/`-prefixed relative
  // pattern is exact.
  testMatch: ['**/tests/unit/**/*.test.ts'],
  // SRT contract suites need a real host sandbox; run via `pnpm test:local-sandbox:contract`.
  // Suites that need a real outside app running have their own config and script.
  testPathIgnorePatterns: ['contract\\.test\\.ts$', 'live\\.test\\.ts$'],
};
