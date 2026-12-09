import satisfies from 'semver/functions/satisfies.js';

const harnessVitestVersion = '4.1.12';
const previousVitestVersion = '4.1.10';
const harnessPackages = new Set([
  'vitest',
  '@vitest/browser',
  '@vitest/browser-playwright',
  '@vitest/browser-preview',
  '@vitest/browser-webdriverio',
  '@vitest/coverage-istanbul',
  '@vitest/coverage-v8',
  '@vitest/ui',
]);

export function migrationHarnessDependencies(manifest: Record<string, unknown>) {
  const updates: Record<string, Record<string, unknown>> = {};
  let hasRunner = false;
  for (const section of [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
  ]) {
    const declared = manifest[section];
    if (declared === undefined) continue;
    if (!declared || typeof declared !== 'object' || Array.isArray(declared)) {
      throw new Error(`Target package.json ${section} must be an object.`);
    }
    const entries = declared as Record<string, unknown>;
    for (const [name, specifier] of Object.entries(entries)) {
      if (!harnessPackages.has(name)) continue;
      const peer = section === 'peerDependencies';
      if (name === 'vitest' && !peer) hasRunner = true;
      if (specifier === previousVitestVersion && !peer) {
        (updates[section] ??= { ...entries })[name] = harnessVitestVersion;
      } else if (
        specifier !== harnessVitestVersion &&
        (typeof specifier !== 'string' ||
          (!peer && name === 'vitest') ||
          !satisfies(harnessVitestVersion, specifier))
      ) {
        throw new Error(
          `Review ${section}.${name} (${String(specifier)}) before installing the migration harness with Vitest ${harnessVitestVersion}.`,
        );
      }
    }
  }
  if (!hasRunner) {
    updates['devDependencies'] = {
      ...((updates['devDependencies'] ?? manifest['devDependencies']) as
        Record<string, unknown> | undefined),
      vitest: harnessVitestVersion,
    };
  }
  return updates;
}
