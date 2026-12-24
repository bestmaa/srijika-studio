import { writeFile } from 'node:fs/promises';
import { digest } from './backend/impact.js';
import { withArtifactBuild, withArtifactRead } from './artifact-io.js';
import { authorizedWorktree } from './build-worktree.js';
import { disclosurePolicy } from './disclosure.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import type { WorkspaceBuildTarget } from './workspace-build-plan.js';

interface Job {
  workspaceRoot: string;
  appRoot: string;
  target: WorkspaceBuildTarget;
  toolchain: readonly string[];
  restore: (text: string) => Promise<void>;
}
const maxBytes = 4 * 1024 * 1024;

export function artifactKey({ target, toolchain }: Job) {
  const env = [
    'PATH',
    'HOME',
    'NODE_ENV',
    'NODE_OPTIONS',
    'CI',
    'TZ',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'SOURCE_DATE_EPOCH',
  ].map((name) => process.env[name] ?? null);
  return digest(
    JSON.stringify([
      'openapi-cache-v1',
      target.id,
      target.root,
      target.kind,
      target.inputRevision,
      target.dependencies,
      target.check,
      target.build,
      target.output,
      toolchain,
      env,
    ]),
  );
}

function metadata(key: string, body: string) {
  return JSON.stringify({ version: 1, key, bytes: Buffer.byteLength(body), digest: digest(body) });
}

async function text(fs: FS, file: string, limit: number) {
  const stat = await fs.inspectRegularFile(file);
  if (stat.nlink !== 1 || stat.size > limit) throw new Error('Unsafe artifact input.');
  return (await fs.readText(file, limit)).source;
}

async function approved(fs: FS, target: WorkspaceBuildTarget, body: string) {
  const doc: unknown = JSON.parse(body);
  if (
    !doc ||
    typeof doc !== 'object' ||
    !('openapi' in doc) ||
    typeof doc.openapi !== 'string' ||
    !('paths' in doc)
  )
    return false;
  const root = await disclosurePolicy(fs.root);
  const app = await disclosurePolicy(fs.resolve(target.root));
  const file = target.output!.root + '/openapi.json';
  const compact = JSON.stringify(doc);
  return (
    root.allowsPath(file) &&
    app.allowsPath(file.slice(target.root.length + 1)) &&
    root.allowsText(compact) &&
    app.allowsText(compact)
  );
}

async function recover(fs: FS, directory: string, key: string, job: Job) {
  return withArtifactRead(fs.root, directory, async () => {
    const proof = await text(fs, directory + '/metadata.json', 1024);
    const body = await text(fs, directory + '/archive.bin', maxBytes);
    if (proof !== metadata(key, body) || !(await approved(fs, job.target, body)))
      throw new Error('Unverified cache entry.');
    return body;
  }).catch(() => undefined);
}

async function publish(fs: FS, dir: string, key: string, job: Job) {
  const file = job.target.output!.root + '/openapi.json';
  const body = await text(fs, file, maxBytes);
  if (!(await approved(fs, job.target, body))) return;
  await withArtifactBuild(
    fs.root,
    dir,
    'cache',
    async () => {
      for (const [name, data] of [
        ['archive.bin', body],
        ['metadata.json', metadata(key, body)],
      ] as const) {
        await fs.inspectDirectory(dir);
        await writeFile(fs.resolve(dir + '/' + name), data, { flag: 'wx', mode: 0o600 });
      }
      if (
        (await text(fs, dir + '/archive.bin', maxBytes)) !== body ||
        (await text(fs, file, maxBytes)) !== body
      )
        throw new Error('Changing output cannot be cached.');
    },
    Buffer.byteLength(body) + Buffer.byteLength(metadata(key, body)),
  );
}

/** Called only after strict checks, on a reviewed plan. Never retry a failed build or restore. */
export function localBuildCache(from?: string) {
  return async (job: Job, build: () => Promise<void>): Promise<'built' | 'restored'> => {
    const { target, workspaceRoot } = job;
    if (
      target.build !== 'openapi' ||
      target.output?.files.length !== 1 ||
      target.output.files[0] !== 'openapi.json' ||
      !/^[0-9a-f]{64}$/u.test(target.inputRevision) ||
      target.output.root !== target.root + '/.srijika/build/' + target.inputRevision
    ) {
      await build();
      return 'built';
    }
    const fs = await FS.open(workspaceRoot);
    const source = from === undefined ? fs : await authorizedWorktree(fs.root, from);
    const key = artifactKey(job);
    const dir = '.srijika/artifacts/cache/' + key;
    const hit = await recover(source, dir, key, job);
    if (hit !== undefined && (await approved(fs, target, hit))) {
      await job.restore(hit);
      return 'restored';
    }
    await build();
    // A busy, unwritable or untrusted cache does not change a verified build result.
    await publish(fs, dir, key, job).catch(() => undefined);
    return 'built';
  };
}
