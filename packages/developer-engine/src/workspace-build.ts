import { storagePreflight } from './artifact-preflight.js';
import { link, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { localBuildCache } from './build-cache.js';
import { checkSrijikaArchitecture } from './architecture.js';
import { inspectBackendArchitecture } from './backend/architecture-only.js';
import { inspectBackendIR } from './backend/ir.js';
import { openApi, publicContract } from './backend/public-contract.js';
import { backendScope } from './backend/selection.js';
import { inspectBrowserProject } from './browser/index.js';
import { disclosurePolicy } from './disclosure.js';
import { type SrijikaProjectFileSystem } from './project-filesystem.js';
import { runSrijikaCommand } from './runtime.js';
import { checkSrijikaUiDiagnostics } from './ui-diagnostics.js';
import {
  prepareWorkspaceBuild,
  type WorkspaceBuildTarget,
  type WorkspaceBuildPlanOptions,
} from './workspace-build-plan.js';

export interface WorkspaceBuildContext {
  workspaceRoot: string;
  appRoot: string;
  target: WorkspaceBuildTarget;
  toolchain: readonly string[];
  restore: (openapi: string) => Promise<void>;
}

export interface WorkspaceBuildHooks {
  build?: (
    context: WorkspaceBuildContext,
    build: () => Promise<void>,
  ) => Promise<'built' | 'restored'>;
}

class BuildCheckError extends Error {}

async function runScript(root: string, step: NonNullable<WorkspaceBuildTarget['typecheck']>) {
  const code = await runSrijikaCommand(
    {
      kind: 'build',
      cwd: root,
      executable: process.platform === 'win32' ? step.manager + '.cmd' : step.manager,
      args: ['run', step.script],
      runtime: 'node',
      packageManager: step.manager,
      description: 'Run the reviewed workspace script.',
    },
    { stdio: 'ignore' },
  ).catch(() => 1);
  if (code !== 0) throw new BuildCheckError('The reviewed ' + step.script + ' script failed.');
}

async function verify(target: WorkspaceBuildTarget, root: string) {
  if (target.kind === 'react') {
    const [architecture, visual] = await Promise.all([
      checkSrijikaArchitecture(root),
      checkSrijikaUiDiagnostics(root),
    ]);
    if (
      architecture.diagnostics.some(({ severity }) => severity === 'error') ||
      (architecture.adoption && !architecture.adoption.summary.fullProjectSuccess)
    )
      throw new BuildCheckError('React ownership verification failed.');
    if (visual.diagnostics.length) throw new BuildCheckError('Strict visual compatibility failed.');
  }
  if (target.kind === 'browser' && (await inspectBrowserProject(root)).diagnostics.length)
    throw new BuildCheckError('Browser architecture verification failed.');
  if (target.kind === 'api') {
    const scope = await backendScope(root);
    if ((await inspectBackendArchitecture(root, scope.target)).diagnostics.length)
      throw new BuildCheckError('Backend architecture verification failed.');
  }
  if (target.typecheck) await runScript(root, target.typecheck);
}

function isExists(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}

async function publish(fs: SrijikaProjectFileSystem, root: string, content: string) {
  const file = root + '/openapi.json';
  if (Buffer.byteLength(content) > 8 * 1024 * 1024)
    throw new BuildCheckError('The OpenAPI artifact exceeds the output limit.');
  const parsed: unknown = JSON.parse(content);
  if (!parsed || typeof parsed !== 'object' || !('openapi' in parsed) || parsed.openapi !== '3.1.0')
    throw new BuildCheckError('The OpenAPI artifact is invalid.');

  let prefix = '';
  const parent = posix.dirname(root);
  for (const segment of parent.split('/')) {
    prefix = prefix ? prefix + '/' + segment : segment;
    try {
      await mkdir(fs.resolve(prefix));
    } catch (error) {
      if (!isExists(error)) throw error;
    }
    await fs.inspectDirectory(prefix);
  }
  async function alreadyPublished() {
    const contents = await fs.readDirectory(root, { allowMissing: true });
    if (!contents.length) return false;
    const expected = contents.length === 1 && contents[0]?.name === 'openapi.json';
    if (
      !expected ||
      (await fs.inspectRegularFile(file)).nlink !== 1 ||
      (await fs.readText(file, 8 * 1024 * 1024)).source !== content
    )
      throw new BuildCheckError('The existing output conflicts with the planned artifact.');
    return true;
  }
  if (await alreadyPublished()) return;

  const temporary = await mkdtemp(join(fs.resolve(parent), '.pending-'));
  try {
    const staged = join(temporary, 'openapi.json');
    await writeFile(staged, content, { flag: 'wx' });
    await fs.inspectRegularFile(staged);
    try {
      await rename(temporary, fs.resolve(root));
    } catch (error) {
      if (await alreadyPublished()) return;
      // Windows cannot replace an existing empty directory by renaming a directory.
      // Publish the staged file exclusively without deleting the directory or replacing a draft.
      if (process.platform !== 'win32') throw error;
      await fs.inspectDirectory(root);
      await link(staged, fs.resolve(file));
      await rm(staged);
      if (!(await alreadyPublished())) throw error;
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function runWorkspaceBuild(
  root: string,
  options: WorkspaceBuildPlanOptions & { planId: string },
  hooks: WorkspaceBuildHooks = {},
) {
  const { fs, plan, toolchain, assertFresh } = await prepareWorkspaceBuild(root, options);
  if (options.planId !== plan.planId)
    throw new Error('Build plan changed. Review a fresh build plan.');
  if (plan.withheldTargets)
    throw new Error('Build plan has withheld targets. Verify the complete workspace locally.');
  await storagePreflight(fs.root);
  const results: {
    id: string;
    status: 'built' | 'restored' | 'checked' | 'failed' | 'manual' | 'blocked';
    message?: string;
  }[] = [];
  const failed = new Set<string>();
  let stale = false;
  for (const target of plan.targets) {
    if (target.build === 'manual') {
      results.push({
        id: target.id,
        status: 'manual',
        message: 'Review this target and run its project verification.',
      });
      failed.add(target.id);
      continue;
    }
    if (stale || target.dependencies.some((dependency) => failed.has(dependency))) {
      results.push({
        id: target.id,
        status: 'blocked',
        message: stale ? 'Workspace inputs changed.' : 'A dependency did not pass verification.',
      });
      failed.add(target.id);
      continue;
    }
    try {
      const appRoot = fs.resolve(target.root);
      await assertFresh();
      await verify(target, appRoot);
      await assertFresh();
      if (target.output) {
        const output = target.output;
        let verifiedOutput = false;
        const restore = async (content: string) => {
          await assertFresh();
          const [parent, child] = await Promise.all([
            disclosurePolicy(fs.root),
            disclosurePolicy(appRoot),
          ]);
          const compact = JSON.stringify(JSON.parse(content));
          const local = output.root.slice(target.root.length + 1) + '/openapi.json';
          if (
            !parent.allowsPath(output.root + '/openapi.json') ||
            !child.allowsPath(local) ||
            !parent.allowsText(compact) ||
            !child.allowsText(compact)
          )
            throw new BuildCheckError('Disclosure rules prevent publishing this artifact.');
          await storagePreflight(fs.root, Buffer.byteLength(content));
          await publish(fs, output.root, content);
          await assertFresh();
          verifiedOutput = true;
        };
        const build = async () => {
          const scope = await backendScope(appRoot);
          const { ir } = await inspectBackendIR(appRoot, scope.target);
          if (!ir) throw new BuildCheckError('Backend declaration verification failed.');
          await restore(JSON.stringify(openApi(publicContract(ir)), null, 2) + '\n');
        };
        const hook =
          hooks.build ??
          (options.cache === 'local' ? localBuildCache(options.cacheFrom) : undefined);
        const status = hook
          ? await hook({ workspaceRoot: fs.root, appRoot, target, toolchain, restore }, build)
          : await build().then(() => 'built' as const);
        if (!verifiedOutput) throw new BuildCheckError('Build output was not verified.');
        await fs.inspectRegularFile(output.root + '/openapi.json');
        results.push({ id: target.id, status });
      } else if (target.buildScript) {
        await runScript(appRoot, target.buildScript);
        results.push({ id: target.id, status: 'built' });
      } else {
        results.push({ id: target.id, status: 'checked' });
      }
      await assertFresh();
    } catch (error) {
      failed.add(target.id);
      stale =
        error instanceof Error &&
        error.message === 'Workspace inputs changed. Review a fresh build plan.';
      const message =
        error instanceof BuildCheckError
          ? error.message
          : stale
            ? 'Workspace inputs changed. Review a fresh build plan.'
            : 'Workspace build failed. Review the selected project locally.';
      if (results.at(-1)?.id === target.id) results.pop();
      results.push({ id: target.id, status: 'failed', message });
    }
  }
  return {
    version: 1 as const,
    planId: plan.planId,
    passed: plan.complete && failed.size === 0,
    results,
  };
}
