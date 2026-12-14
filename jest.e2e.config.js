/**
 * Sincronizador de ponta a ponta: celulares simulados contra o servidor Supabase LOCAL.
 *   npm run test:sync                      tudo
 *   npm run test:sync -- random            só o teste aleatório
 *   SYNC_SEED=7 npm run test:sync -- random   repete uma semente (ver random.e2e.ts)
 */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/sync/__e2e__/**/*.e2e.ts'],
  moduleNameMapper: { '^@/assets/(.*)$': '<rootDir>/assets/$1', '^@/(.*)$': '<rootDir>/src/$1' },
  transform: { '\\.[jt]sx?$': 'babel-jest' },
  globalSetup: '<rootDir>/src/sync/__e2e__/global-setup.ts',
  // Um servidor só: os testes dividem as mesmas contas.
  maxWorkers: 1,
  testTimeout: 60_000,
};
