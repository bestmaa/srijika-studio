import { posix } from 'node:path';
import semver from 'semver';
import { SRIJIKA_PACKAGE_VERSION } from '../../workspace.js';
import { loadProjectImpact } from '../context.js';
import { planAffectedTests } from '../affected-tests.js';
import type { BackendTarget } from '../binding-plan.js';
import type { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import { digest, readCurrent } from './files.js';

export type ModuleUpdateOptions = {
  core?: string;
  migrations?: 'review' | 'block';
};

const validVersion = (value: unknown): value is string =>
  typeof value === 'string' && semver.valid(value) === value && !semver.prerelease(value);

export async function moduleCore(
  fs: SrijikaProjectFileSystem,
  directory: string,
  target: BackendTarget,
  proposed: string | undefined,
) {
  const packagePath = posix.join(directory, 'package.json');
  const source = await readCurrent(fs, packagePath);
  const manifest = source
    ? (JSON.parse(source) as {
        dependencies?: Record<string, unknown>;
        devDependencies?: Record<string, unknown>;
      })
    : undefined;
  const requirements = [
    manifest?.dependencies?.['@srijika/cli'],
    manifest?.devDependencies?.['@srijika/cli'],
  ].filter((value) => value !== undefined);
  const pinned =
    requirements.length === 1 && validVersion(requirements[0]) ? requirements[0] : null;
  const engine = SRIJIKA_PACKAGE_VERSION;
  const chosen = proposed ?? pinned;
  const blockers: string[] = [];
  if (proposed && (!validVersion(proposed) || proposed !== pinned || proposed !== engine))
    blockers.push(
      'Pin the proposed core version in the project and run that exact Srijika release.',
    );
  const compatible =
    chosen &&
    validVersion(engine) &&
    semver.major(chosen) === semver.major(engine) &&
    (semver.major(engine) > 0 || semver.minor(chosen) === semver.minor(engine));
  if (chosen && !compatible && !blockers.length)
    blockers.push('The engine and the pinned core use different compatibility lines.');
  const evidence = [source === undefined ? null : digest(source)];
  for (const name of target === 'go'
    ? ['go.mod', 'go.sum']
    : target === 'rust'
      ? ['Cargo.toml', 'Cargo.lock']
      : target === 'python'
        ? ['pyproject.toml', 'requirements.txt']
        : []) {
    const content = await readCurrent(fs, posix.join(directory, name));
    evidence.push(content === undefined ? null : digest(content));
  }
  return {
    core: {
      pinned,
      proposed: proposed ?? null,
      engine,
      compatibility: !chosen ? 'unknown' : blockers.length ? 'incompatible' : 'compatible',
    },
    blockers,
    fingerprint: digest(JSON.stringify(evidence)),
  };
}

export async function moduleUpgradeTests(fs: SrijikaProjectFileSystem, changed: string[]) {
  try {
    const { root, graph } = await loadProjectImpact(fs.root, undefined, { cache: 'off' });
    if (root !== fs.root || !graph.nodes.length) throw new Error();
    const source = changed.filter((file) => /\.(?:[cm]?[jt]sx?|go|rs|py|css)$/u.test(file));
    const result =
      source.length && source.length <= 64
        ? planAffectedTests(graph, source)
        : planAffectedTests(graph, [], true);
    return {
      mode: result.mode,
      files: result.tests.map(({ file }) => file),
      warnings: result.warnings,
      executed: false as const,
      revision: graph.revision,
    };
  } catch {
    return {
      mode: 'fallback',
      files: [],
      warnings: ['Run the full project suite when dependency evidence is unavailable.'],
      executed: false as const,
      revision: null,
    };
  }
}
