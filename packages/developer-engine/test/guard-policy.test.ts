import { join } from 'node:path';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { expect, it, vi, onTestFinished } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';
import { digest } from '../src/backend/modules/files.js';
import { planProductPackChange, applyProductPackChange } from '../src/pack-lifecycle/index.js';
import { initGuard, resolveGuardPolicy, inspectGuardPack } from '../src/guard/policy.js';
import { guardFeedback, finishGuard } from '../src/guard/gate.js';
import { wireGuardBuild } from '../src/guard/wiring.js';
import { acquireClaim, releaseClaim } from '../src/project-claims.js';
import { createGoals, checkpointGoal } from '../src/project-goals.js';
import { archives, manifestOf, save, temporary } from './product-packs-fixture.js';

async function fixture() {
  const folder = await temporary();
  const root = join(folder, 'shop');
  await mkdir(root);
  await mkdir(join(folder, 'state'));
  vi.stubEnv('XDG_STATE_HOME', join(folder, 'state'));
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  return root;
}

it('never silently changes an existing policy, including with a forced strict check', async () => {
  const root = await fixture();
  expect(await resolveGuardPolicy(root)).toMatchObject({ mode: 'off', configured: false });
  expect(await guardFeedback(root)).toMatchObject({ skipped: true, allowed: true });
  await initGuard(root, 'observe');
  expect(await guardFeedback(root)).toMatchObject({ passed: false, allowed: true });
  expect(await finishGuard(root, { strict: true })).toMatchObject({
    verified: false,
    allowed: false,
  });
  await expect(initGuard(root, 'balanced')).rejects.toThrow(/existing/);
  expect((await resolveGuardPolicy(root)).mode).toBe('observe');
  for (const raw of [
    '{"version":1,"mode":"typo"}',
    '{"version":1,"mode":"strict","mode":"off"}',
    '{"version":1,"mode":"strict","exec":"untrusted"}',
  ]) {
    await writeFile(join(root, 'srijika.guard.json'), raw);
    await expect(resolveGuardPolicy(root)).rejects.toThrow();
  }
});

it('wires the package build only on explicit review and preserves the original script', async () => {
  const root = await fixture();
  await initGuard(root, 'strict');
  const file = join(root, 'package.json');
  const source = JSON.stringify({
    scripts: { build: 'node build.mjs || exit 1', other: 'unchanged' },
  });
  await writeFile(file, source);
  const plan = await wireGuardBuild(root, 'npm');
  expect(await readFile(file, 'utf8')).toBe(source);
  await expect(wireGuardBuild(root, 'pnpm', plan.planId)).rejects.toThrow(/Stale/);
  await writeFile(file, source + ' ');
  await expect(wireGuardBuild(root, 'npm', plan.planId)).rejects.toThrow(/Stale/);
  await writeFile(file, source);
  await wireGuardBuild(root, 'npm', plan.planId);
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
    scripts: {
      'build:original': 'node build.mjs || exit 1',
      build: 'srijika guard finish --strict && npm run build:original --',
      other: 'unchanged',
    },
  });
  await expect(wireGuardBuild(root, 'npm')).rejects.toThrow(/conflicting/);
});

it('binds additional tests to the active installed pack and rejects altered requirements', async () => {
  const root = await fixture();
  await initializeBackend(root, 'sqlite');
  await save(root);
  const manifest = manifestOf();
  const entry = {
    schemaVersion: 1,
    pack: { name: manifest.name, version: manifest.version },
    modules: manifest.modules.map((m) => ({ ...m, checks: ['architecture', 'tests'] })),
  };
  const raw = JSON.stringify(entry);
  const path = 'review.json';
  const update = async (text: string) => {
    await writeFile(join(root, path), text);
    await writeFile(
      join(root, 'srijika.guard.json'),
      JSON.stringify({ version: 1, mode: 'balanced', packs: [{ path, sha256: digest(text) }] }),
    );
  };
  await update(raw);
  expect((await inspectGuardPack(root, path)).sha256).toBe(digest(raw));
  await expect(resolveGuardPolicy(root)).rejects.toThrow();
  const change = async (action: 'install' | 'disable' | 'enable' | 'remove') => {
    const options = { bindings: ['builtin'] };
    const plan = await planProductPackChange(root, 'pack.json', action, options);
    await applyProductPackChange(root, 'pack.json', action, plan.planId!, options);
  };
  await change('install');
  expect(await resolveGuardPolicy(root)).toMatchObject({
    tests: true,
    activePacks: [manifest.name],
  });
  const file = join(root, archives[0]!.receipt.manifest.files[0]!.path);
  const source = await readFile(file);
  await writeFile(file, 'changed');
  await expect(resolveGuardPolicy(root)).rejects.toThrow(/differs/);
  await writeFile(file, source);
  await change('disable');
  expect(await resolveGuardPolicy(root)).toMatchObject({ tests: false, disabledPacks: 1 });
  expect(await resolveGuardPolicy(root, true)).toMatchObject({ tests: true });
  await change('enable');
  await writeFile(join(root, path), raw + ' ');
  await expect(resolveGuardPolicy(root)).rejects.toThrow(/checksum/);
  await update(JSON.stringify({ ...entry, modules: entry.modules.slice(1) }));
  await expect(resolveGuardPolicy(root)).rejects.toThrow(/pins/);
  await update(JSON.stringify({ ...entry, exec: 'untrusted' }));
  await expect(resolveGuardPolicy(root)).rejects.toThrow(/Invalid Guard/);
  await update(raw);
  await change('remove');
  await expect(resolveGuardPolicy(root)).rejects.toThrow();
}, 30000);

it('checks overlapping edits without disclosing claim owners and respects release', async () => {
  const root = await fixture();
  await initializeBackend(root, 'sqlite');
  await initGuard(root, 'balanced');
  const [goal] = await createGoals(root, [
    { id: 'billing', title: 'Billing', criteria: ['Review changes'] },
  ]);
  const base = goal!.revision;
  await checkpointGoal(root, 'billing', { action: 'start', revision: base });
  const path = 'src/features/price/price.ts';
  const result = await acquireClaim(root, {
    owner: 'mira',
    goal: 'billing',
    mode: 'write',
    path,
    base,
  });
  if (!result.acquired) throw Error('Fixture could not obtain claim');
  const blocked = await guardFeedback(root, { changed: [path], owner: 'dev' });
  expect(blocked).toMatchObject({ allowed: false, conflicts: 1 });
  expect(JSON.stringify(blocked)).not.toContain('mira');
  expect(await guardFeedback(root, { changed: [path], owner: 'mira' })).toMatchObject({
    conflicts: 0,
  });
  await releaseClaim(root, result.claim.id, 'mira');
  expect(await guardFeedback(root, { changed: [path], owner: 'dev' })).toMatchObject({
    conflicts: 0,
  });
}, 20000);
