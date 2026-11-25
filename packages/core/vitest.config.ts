import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['development'] },
  test: { include: ['test/**/*.test.ts'], testTimeout: 120_000 },
});
