import { readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';
import { digest } from '../src/backend/modules/files.js';
import { serialize } from '../src/backend/modules/portable/archive/format.js';
import {
  planProductPackChange,
  applyProductPackChange,
  type PackAction,
} from '../src/pack-lifecycle/index.js';
import { archives, manifestOf, save, temporary } from './product-packs-fixture.js';

const options = { bindings: ['builtin'] };
async function fixture() {
  const root = await temporary();
  await initializeBackend(root, 'sqlite');
  await save(root);
  const [base, core] = archives;
  const file = base!.receipt.manifest.files[0]!.path;
  const revised = 'export const changed = true;\n';
  const { feature, manifest, notices } = base!.receipt;
  const version = '1.1.0';
  const changed = serialize(
    {
      feature,
      manifest: { ...manifest, version, files: [{ path: file, sha256: digest(revised) }] },
      notices,
    },
    [revised],
  );
  const items = [changed, core!];
  await rename(join(root, 'pack.json'), join(root, 'first.json'));
  await save(root, items, { ...manifestOf(items), version });
  const plan = (action: PackAction, path = 'first.json') =>
    planProductPackChange(root, path, action, options);
  const apply = async (action: PackAction, path = 'first.json') => {
    const p = await plan(action, path);
    expect(p.blockers).toEqual([]);
    return applyProductPackChange(root, path, action, p.planId!, options);
  };
  return { root, file: join(root, file), apply, plan };
}

it('protects a pinned dependency, upgrades and restores a complete pack and supports disable and removal', async () => {
  const { root, file, apply, plan } = await fixture();
  const initial = await apply('install');
  expect(initial.modules).toEqual(['core', '@shop/cart']);
  const original = await readFile(file, 'utf8');
  const local = join(root, 'src/features/cart/notes.md');
  await writeFile(local, 'retained');
  const update = await apply('upgrade', 'pack.json');
  expect(update.recoveryDigest).toEqual(initial.digest);
  expect(await readFile(file, 'utf8')).toContain('changed');
  await apply('rollback');
  expect(await readFile(file, 'utf8')).toEqual(original);
  await apply('disable');
  await expect(readFile(file)).rejects.toThrow();
  expect(await readFile(local, 'utf8')).toBe('retained');
  await expect(plan('disable')).rejects.toThrow(/disabled/);
  await apply('enable');
  await apply('remove');
  await expect(readFile(file)).rejects.toThrow();
  expect(await readFile(local, 'utf8')).toBe('retained');
  expect((await readdir(root)).filter((name) => name.startsWith('srijika.pack-'))).toEqual([]);
}, 30000);

it('stops on local edits, changed source revisions and stale approvals', async () => {
  const { root, file, apply, plan } = await fixture();
  const pending = await plan('install');
  await writeFile(join(root, 'extra.ts'), 'export {};');
  await expect(
    applyProductPackChange(root, 'first.json', 'install', pending.planId!, options),
  ).rejects.toThrow(/stale/);
  await apply('install');
  const update = await plan('upgrade', 'pack.json');
  await writeFile(file, 'custom');
  expect((await plan('upgrade', 'pack.json')).blockers.join(' ')).toContain('local edit');
  await expect(
    applyProductPackChange(root, 'pack.json', 'upgrade', update.planId!, options),
  ).rejects.toThrow(/stale/);
  expect(await readFile(file, 'utf8')).toBe('custom');
  expect((await plan('remove')).planId).toBeNull();
}, 20000);

it('requires independent approval for a schema impact and never opens a database', async () => {
  const root = await temporary();
  await initializeBackend(root, 'sqlite');
  const feature = 'src/features/tables';
  const path = feature + '/tables.resource.ts';
  const source =
    "export default {id:'tables',fields:{id:{type:'uuid',primary:true}},operations:{read:{policy:'public'}}};\n";
  const pack = serialize(
    {
      feature,
      manifest: {
        ...archives[1]!.receipt.manifest,
        resources: ['tables'],
        files: [{ path, sha256: digest(source) }],
      },
      notices: ['MIT'],
    },
    [source],
  );
  await save(root, [pack]);
  const preview = await planProductPackChange(root, 'pack.json', 'install', options);
  expect(preview.migrationDigest).toMatch(/^[a-f0-9]{64}$/);
  await expect(
    applyProductPackChange(root, 'pack.json', 'install', preview.planId!, options),
  ).rejects.toThrow(/separate/);
  await expect(readFile(join(root, path))).rejects.toThrow();
  await applyProductPackChange(root, 'pack.json', 'install', preview.planId!, {
    ...options,
    migrationConsent: preview.migrationDigest!,
  });
  expect(await readFile(join(root, path), 'utf8')).toBe(source);
  expect(
    (await readdir(root, { recursive: true })).filter((path) =>
      /\.sqlite|\.db$|\.sql$/u.test(path),
    ),
  ).toEqual([]);
}, 20000);
