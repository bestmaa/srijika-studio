import { expect, it } from 'vitest';
import { migrationHarnessDependencies } from '../src/react-migration-test-dependencies.js';

it('moves the previous exact runner and its paired official providers together', () => {
  const manifest = {
    dependencies: { '@vitest/browser-playwright': '4.1.10' },
    devDependencies: {
      vitest: '4.1.10',
      '@vitest/coverage-v8': '4.1.10',
      '@vitest/ui': '^4.1.10',
      unrelated: '4.1.10',
    },
    optionalDependencies: { '@vitest/coverage-istanbul': '4.1.10' },
    peerDependencies: { vitest: '^4.1.0' },
  };
  const updated = { ...manifest, ...migrationHarnessDependencies(manifest) };
  expect(updated).toEqual({
    dependencies: { '@vitest/browser-playwright': '4.1.12' },
    devDependencies: {
      vitest: '4.1.12',
      '@vitest/coverage-v8': '4.1.12',
      '@vitest/ui': '^4.1.10',
      unrelated: '4.1.10',
    },
    optionalDependencies: { '@vitest/coverage-istanbul': '4.1.12' },
    peerDependencies: { vitest: '^4.1.0' },
  });
  expect(migrationHarnessDependencies(updated)).toEqual({});
});

it('adds a missing runner and preserves its existing dependency section', () => {
  expect(
    migrationHarnessDependencies({ devDependencies: { '@vitest/browser': '4.1.10' } }),
  ).toEqual({
    devDependencies: { vitest: '4.1.12', '@vitest/browser': '4.1.12' },
  });
  expect(migrationHarnessDependencies({ dependencies: { vitest: '4.1.10' } })).toEqual({
    dependencies: { vitest: '4.1.12' },
  });
});

it('rejects incompatible user selections without mutating the package', () => {
  for (const specifier of ['4.1.9', '>=5', 'workspace:*']) {
    const manifest = { devDependencies: { vitest: '4.1.10', '@vitest/coverage-v8': specifier } };
    expect(() => migrationHarnessDependencies(manifest)).toThrow(
      'devDependencies.@vitest/coverage-v8',
    );
    expect(manifest.devDependencies.vitest).toBe('4.1.10');
  }
  expect(() => migrationHarnessDependencies({ peerDependencies: { vitest: '4.1.10' } })).toThrow(
    'peerDependencies.vitest',
  );
});
