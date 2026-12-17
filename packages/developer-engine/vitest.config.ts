import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    environment: 'node',
    include:
      mode === 'restaurant'
        ? ['test/restaurant/pilot.contract.ts']
        : mode === 'restaurant-python'
          ? ['test/restaurant/python.contract.ts']
          : mode === 'python-benchmark'
            ? ['test/benchmarks/python.contract.ts']
            : mode === 'benchmarks'
              ? ['test/benchmarks/run.contract.ts']
              : mode === 'orders-compat'
                ? ['test/compatibility/*.contract.ts', 'test/compatibility/*.test.ts']
                : ['test/**/*.test.ts'],
  },
}));
