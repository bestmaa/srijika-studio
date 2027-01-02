import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import {
  disclosurePolicy,
  guardRevision,
  guardRevisionExcludesPath,
  loadProjectImpact,
  planAffectedTests,
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
} from '@srijika/developer-engine';
import { executeGuardTestFiles } from './guard-test-runner.js';

export interface GuardTestPlan {
  planId: string;
  scope: 'full' | 'affected';
  files: string[];
  blocked: string[];
  warnings: string[];
}

const script = /\.[cm]?[jt]sx?$/i;
const nodeScript = /\.[cm]?[jt]s$/;
const testName = /(?:^|[._-])(?:test|spec|cy)\.[cm]?[jt]sx?$|^(?:test|spec)[-_]/i;
const testDirectory = /(?:^|\/)(?:tests?|__tests__|e2e|spec|cypress)\//i;
const nativeTests = /(?:^test_.*\.py$|(?:_test\.(?:go|py)|Tests\.swift)$)/;
const otherRunner =
  /^(?:(?:vitest|jest|playwright|cypress|ava|karma|wdio)\.config\.|\.(?:mocha|ava)rc(?:\.|$)|(?:Cargo\.toml|go\.mod|pytest\.ini|tox\.ini|pyproject\.toml|Package\.swift)$)/;

function isTest(path: string) {
  const name = posix.basename(path);
  return (
    nativeTests.test(name) ||
    (script.test(name) && (testName.test(name) || testDirectory.test(path)))
  );
}

function allowedTestPath(path: string, policy: Awaited<ReturnType<typeof disclosurePolicy>>) {
  return (
    !path.startsWith('-') &&
    !path.split('/').some((segment) => segment.startsWith('.')) &&
    !guardRevisionExcludesPath(path) &&
    policy.allowsPath(path)
  );
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function supportsPackageTests(fs: SrijikaProjectFileSystem, path: string) {
  if ((await fs.inspectRegularFile(path)).nlink !== 1) return false;
  const data: unknown = JSON.parse((await fs.readText(path, 256 * 1024)).source);
  if (!object(data) || data['workspaces'] !== undefined || data['jest'] !== undefined) return false;
  const scripts = data['scripts'];
  return (
    scripts === undefined ||
    (object(scripts) &&
      Object.entries(scripts).every(
        ([name, command]) =>
          !/^(?:pre|post)?test(?:$|[:_-])/.test(name) ||
          (path === 'package.json' && name === 'test' && command === 'node --test'),
      ))
  );
}

async function testInventory(
  fs: SrijikaProjectFileSystem,
  policy: Awaited<ReturnType<typeof disclosurePolicy>>,
) {
  const blocked = new Set<string>();
  const files: string[] = [];
  try {
    const paths = await fs.walkFiles([''], {
      maximumFiles: 8192,
      maximumEntries: 65536,
      ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
      allowIgnoredDirectorySymlinks: true,
      batchValidation: true,
      acceptFile: (name) =>
        script.test(name) ||
        nativeTests.test(name) ||
        otherRunner.test(name) ||
        name === 'package.json',
    });
    for (const { relativePath: path } of paths) {
      const name = posix.basename(path);
      if (name === 'package.json' || otherRunner.test(name)) {
        if (
          !allowedTestPath(path, policy) ||
          otherRunner.test(name) ||
          !(await supportsPackageTests(fs, path))
        ) {
          blocked.add('The project has unsupported test runner configuration or scripts.');
        }
      } else if (isTest(path)) {
        if (!allowedTestPath(path, policy) || (await fs.inspectRegularFile(path)).nlink !== 1) {
          blocked.add('At least one test path is hidden, withheld, or unsafe.');
        } else if (!nodeScript.test(path) || /\.cy\./i.test(name) || /\.d\.[cm]?ts$/.test(name)) {
          blocked.add('At least one test file requires an unsupported runner or file format.');
        } else files.push(path);
      }
    }
  } catch {
    blocked.add('Guard could not safely inventory the test suite.');
  }
  if (!files.length) blocked.add('No supported test files were found.');
  return { files: files.sort(), blocked: [...blocked].sort() };
}

async function affectedFiles(fs: SrijikaProjectFileSystem, changed: string[], files: string[]) {
  if (changed.length > 64) return undefined;
  try {
    const existing = await Promise.all(changed.map((file) => fs.isRegularFile(file)));
    if (existing.includes(false)) return undefined;
    const { graph, root: graphRoot } = await loadProjectImpact(fs.root, undefined, {
      cache: 'off',
    });
    if (graphRoot !== fs.root || graph.withheld) return undefined;
    const planned = planAffectedTests(
      graph,
      changed.map((file) => './' + file),
    );
    if (planned.mode !== 'selected') return undefined;
    const indexed = new Set(
      graph.nodes.filter(({ kind }) => kind === 'test').map((node) => node.location.file),
    );
    const supported = new Set(files);
    if (
      files.some((file) => !indexed.has(file)) ||
      planned.tests.some(({ file }) => !supported.has(file))
    ) {
      return undefined;
    }
    return planned.tests.map(({ file }) => file).sort();
  } catch {
    return undefined;
  }
}

export async function planGuardTests(
  root: string,
  changed: readonly string[],
  revision: string,
): Promise<GuardTestPlan> {
  const fs = await SrijikaProjectFileSystem.open(root);
  const policy = await disclosurePolicy(fs.root);
  const inventory = await testInventory(fs, policy);
  const paths = [...new Set(changed)].sort();
  const { blocked } = inventory;
  if (paths.some((path) => !allowedTestPath(path, policy))) {
    blocked.push('At least one changed path is outside Guard test review.');
  }
  const selection =
    paths.length && !blocked.length ? await affectedFiles(fs, paths, inventory.files) : undefined;
  const scope = selection ? 'affected' : 'full';
  const files = selection ?? inventory.files;
  const warnings =
    paths.length && !selection && !blocked.length
      ? ['Impact coverage is incomplete. Review the full test suite.']
      : [];
  const planId = createHash('sha256')
    .update(
      JSON.stringify([
        'guard-tests-v1',
        fs.root,
        revision,
        policy.revision,
        process.versions.node,
        paths,
        scope,
        files,
        blocked,
        warnings,
      ]),
    )
    .digest('hex');
  return { planId, scope, files, blocked, warnings };
}

export async function runGuardTests(
  root: string,
  changed: readonly string[],
  approvedPlanId: string,
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const revision = await guardRevision(fs.root);
  const plan = await planGuardTests(fs.root, changed, revision);
  if (plan.planId !== approvedPlanId || (await guardRevision(root)) !== revision) {
    throw new Error('The approved Guard test plan is stale. Preview the test plan again.');
  }
  const { scope, files, blocked } = plan;
  if (blocked.length) return { status: 'missing' as const, count: 0, scope };
  const outcome = await executeGuardTestFiles(
    fs.root,
    files.map((file) => fs.resolve(file)),
  );
  if ((await guardRevision(root)) !== revision) {
    throw new Error(
      'The project changed during Guard test execution. Preview the test plan again.',
    );
  }
  return { ...outcome, scope };
}
