import { digest, writePlan } from '../backend/modules/files.js';
import { parseUniqueJson } from '../product-packs/manifest.js';
import { SrijikaProjectFileSystem as FS } from '../project-filesystem.js';
import { resolveGuardPolicy } from './policy.js';

const target = 'package.json';
const inner = 'build:original';
function record(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === 'object' && !Array.isArray(input);
}

export async function wireGuardBuild(root: string, manager: string, approved?: string) {
  if (manager !== 'npm' && manager !== 'pnpm') throw new Error('Choose npm or pnpm.');
  const fs = await FS.open(root);
  const policy = await resolveGuardPolicy(root);
  if (policy.mode !== 'strict') throw new Error('Select strict mode before wiring a build.');
  if ((await fs.inspectRegularFile(target)).nlink !== 1)
    throw new Error('Use a single package manifest.');
  const { source } = await fs.readText(target, 1024 * 1024);
  const manifest = parseUniqueJson(source);
  if (!record(manifest) || !record(manifest['scripts']))
    throw new Error('Expected package scripts.');
  const scripts = manifest['scripts'];
  const original = scripts['build'];
  const build =
    'srijika guard finish --strict && ' +
    manager +
    ' run ' +
    inner +
    (manager === 'npm' ? ' --' : '');
  if (
    typeof original !== 'string' ||
    !original.trim() ||
    original.includes('srijika guard') ||
    [inner, 'pre' + inner, 'post' + inner, 'prebuild'].some((k) => Object.hasOwn(scripts, k))
  )
    throw new Error(
      'Expected an unguarded build without conflicting scripts. Review manual wiring.',
    );
  scripts[inner] = original;
  scripts['build'] = build;
  const next = JSON.stringify(manifest, null, 2) + '\n';
  const current = digest(source);
  const planId = digest(
    JSON.stringify(['guard-build-v1', fs.root, policy.policyId, current, next]),
  );
  if (approved !== undefined) {
    if (approved !== planId) throw new Error('Stale Guard wiring plan. Review the command again.');
    await writePlan(fs, [{ path: target, current, status: 'update', source: next, edited: false }]);
  }
  return {
    planId,
    applied: approved !== undefined,
    target,
    build,
    preservedAs: inner,
    originalDigest: digest(original),
  };
}
