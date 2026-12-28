module.exports = {
  testEnvironment: 'node',
  testMatch: [
    '**/tests/**/*.test.js'
  ],
  modulePathIgnorePatterns: [
    '<rootDir>/dist/'
  ],
  collectCoverage: false,
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov'],
  collectCoverageFrom: [
    'src/voices.js',
    'src/helpers.js'
  ],
  clearMocks: true,
  restoreMocks: true,
  testTimeout: 10000,
  verbose: true
};
