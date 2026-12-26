import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';
import { initializeBackend, openSqliteDatabase } from '../src/backend/database.js';
import {
  planBackendMigration,
  readMigrations,
  runBackendMigrations,
} from '../src/backend/migrations.js';
import {
  packFeature,
  planArchiveInstall,
  applyArchiveInstall,
  planFeatureExport,
} from '../src/backend/modules/portable/index.js';
import { serialize, verifyArchive } from '../src/backend/modules/portable/archive/format.js';
import {
  applyArchiveUpgrade,
  planArchiveUpgrade,
} from '../src/backend/modules/portable/archive/upgrade.js';
import { digest } from '../src/backend/modules/files.js';
import { applyModuleRecovery, planModuleRecovery } from '../src/backend/modules/recovery.js';

const feature = 'api/src/features/orders',
  archive = 'orders.sjm';
const metadata = {
  name: '@shop/orders',
  version: '1.0.0',
  targets: [{ target: 'typescript', requires: [] }],
  dependencies: [],
  permissions: ['orders.read'],
  setup: ['Review access.'],
  notices: ['Copyright Example Shop\nDistributed under the MIT license.'],
};

async function fixture() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'sj-archive-')));
  onTestFinished(() => rm(parent, { force: true, recursive: true }));
  const a = join(parent, 'a'),
    b = join(parent, 'b');
  for (const dir of [a, b]) {
    await mkdir(join(dir, 'api'), { recursive: true });
    await initializeBackend(join(dir, 'api'), 'sqlite');
    await writeFile(
      join(dir, 'srijika.workspace.json'),
      JSON.stringify({ version: 3, apps: [{ id: 'api', root: 'api', kind: 'api' }] }),
    );
  }
  async function add(name: string, release: unknown) {
    const dir = 'api/src/features/' + name;
    await mkdir(join(a, dir));
    await writeFile(
      join(a, dir, name + '.resource.ts'),
      "export default {id:'" +
        name +
        "',fields:{id:{type:'uuid',primary:true}},operations:{read:{policy:'public'}}};\n",
    );
    await writeFile(join(a, dir, 'README.md'), '\ufeffReview this module.\r\n');
    await writeFile(join(a, dir, 'empty.md'), '');
    await writeFile(join(a, 'release.json'), JSON.stringify(release));
    const { planId } = await planFeatureExport(a, dir);
    const result = await packFeature(a, dir, planId!, 'release.json', name + '.sjm');
    await copyFile(join(a, name + '.sjm'), join(b, name + '.sjm'));
    return { result, planId: planId! };
  }
  return { a, b, add, ...(await add('orders', metadata)) };
}

it('reproduces exact archives and previews permissions and SQL before an offline workspace install', async () => {
  const { a, b, result, planId } = await fixture();
  const second = await packFeature(a, feature, planId, 'release.json', 'repeat.sjm');
  expect(second.sha256).toEqual(result.sha256);
  expect(await readFile(join(a, archive))).toEqual(await readFile(join(a, 'repeat.sjm')));
  await expect(packFeature(a, feature, planId, 'release.json', archive)).rejects.toThrow();
  const options = { sha256: result.sha256 };
  const plan = await planArchiveInstall(b, archive, options);
  expect(plan).toMatchObject({
    blockers: [],
    manifest: { permissions: ['orders.read'] },
    notices: metadata.notices,
    unchanged: false,
  });
  expect(plan.migration?.sql.join(' ')).toMatch(/CREATE TABLE/i);
  expect(JSON.stringify(plan)).not.toContain('Review this module.');
  expect(await readdir(join(b, 'api/src/features'))).toEqual([]);
  await expect(applyArchiveInstall(b, archive, 'wrong', options)).rejects.toThrow(/stale/);
  expect(await applyArchiveInstall(b, archive, plan.planId!, options)).toEqual(plan);
  for (const { path } of result.manifest.files)
    expect(await readFile(join(b, path))).toEqual(await readFile(join(a, path)));
  expect(await readFile(join(b, plan.record), 'utf8')).toContain('Copyright Example Shop');
  expect(await readdir(join(b, 'api'))).not.toContain('migrations');
  const retry = await planArchiveInstall(b, archive, options);
  expect(retry.unchanged).toBe(true);
  expect(await applyArchiveInstall(b, archive, retry.planId!, options)).toEqual(retry);
  await writeFile(join(b, feature, 'README.md'), 'local edit');
  await expect(planArchiveInstall(b, archive)).rejects.toThrow(/changed/);
  expect(await readFile(join(b, feature, 'README.md'), 'utf8')).toBe('local edit');
});

it('plans an offline patch, preserves extension code and pins an unrelated module', async () => {
  const { b, add } = await fixture();
  await add('invoices', { ...metadata, name: 'invoices' });
  for (const path of [archive, 'invoices.sjm']) {
    const install = await planArchiveInstall(b, path);
    await applyArchiveInstall(b, path, install.planId!);
  }
  const api = join(b, 'api');
  await planBackendMigration(api);
  await runBackendMigrations(api, 'apply');
  const history = await readMigrations(api);
  const db = await openSqliteDatabase(api);
  const order = '00000000-0000-4000-8000-000000000001';
  try {
    await db.query('INSERT INTO srijika_data_orders(id) VALUES ($1)', [order]);
  } finally {
    await db.close();
  }
  const original = verifyArchive(await readFile(join(b, archive), 'utf8'));
  const { feature, manifest, notices } = original.receipt;
  const contents = [...original.contents];
  const readme = manifest.files.findIndex(({ path }) => path.endsWith('README.md'));
  contents[readme] = 'Updated local release.\n';
  const files = manifest.files.map((file, i) => ({ ...file, sha256: digest(contents[i]!) }));
  const output = join(b, 'upgrade.sjm');
  async function release(version: string) {
    await writeFile(
      output,
      serialize({ feature, manifest: { ...manifest, files, version }, notices }, contents).source,
    );
  }
  const override = join(b, 'api/src/features/local-policy.ts');
  await writeFile(override, 'export const limit = 4;\n');
  await release('2.0.0');
  const breaking = await planArchiveUpgrade(b, 'upgrade.sjm');
  expect(breaking.blockers).toContain(
    'The release is not a forward stable update on this compatibility line.',
  );
  expect(breaking).not.toHaveProperty('planId');
  await release('1.0.1');
  const plan = await planArchiveUpgrade(b, 'upgrade.sjm', { version: '1.0.1' });
  expect(plan).toMatchObject({
    from: '1.0.0',
    to: '1.0.1',
    blockers: [],
    core: { compatibility: 'unknown' },
    verification: { executed: false },
  });
  expect(plan.versions).toContainEqual({ name: 'invoices', version: '1.0.0' });
  expect((await planArchiveUpgrade(b, 'upgrade.sjm', { core: '9.9.9' })).blockers).toContain(
    'Pin the proposed core version in the project and run that exact Srijika release.',
  );
  const localReadme = join(b, files[readme]!.path);
  await writeFile(localReadme, 'Project edit.');
  await expect(
    applyArchiveUpgrade(b, 'upgrade.sjm', plan.planId!, { version: '1.0.1' }),
  ).rejects.toThrow(/stale|blocked/i);
  const conflict = await planArchiveUpgrade(b, 'upgrade.sjm');
  expect(conflict.blockers).toContain('Three-way conflict: ' + files[readme]!.path);
  expect(conflict.files.find(({ path }) => path === files[readme]!.path)).toMatchObject({
    base: manifest.files[readme]!.sha256,
    local: digest('Project edit.'),
    incoming: files[readme]!.sha256,
  });
  expect(await readFile(localReadme, 'utf8')).toBe('Project edit.');
  await writeFile(localReadme, original.contents[readme]!);
  const applied = await applyArchiveUpgrade(b, 'upgrade.sjm', plan.planId!, { version: '1.0.1' });
  if (!('recoveryId' in applied) || !applied.recoveryId) throw new Error('Expected a recovery ID.');
  expect(await readFile(localReadme, 'utf8')).toBe(contents[readme]);
  expect(await readFile(override, 'utf8')).toBe('export const limit = 4;\n');
  const approved = await planModuleRecovery(b, applied.recoveryId);
  if (!approved.planId) throw new Error('Expected a recovery plan.');
  await writeFile(localReadme, 'Independent source edit.');
  expect((await planModuleRecovery(b, applied.recoveryId)).blockers).toContain(
    'Review independent edits in ' + files[readme]!.path,
  );
  await expect(applyModuleRecovery(b, applied.recoveryId, approved.planId)).rejects.toThrow(
    /blocked/,
  );
  expect(await readFile(localReadme, 'utf8')).toBe('Independent source edit.');
  await writeFile(localReadme, contents[readme]);
  await applyModuleRecovery(b, applied.recoveryId, approved.planId);
  expect(await readFile(localReadme, 'utf8')).toBe(original.contents[readme]);
  expect(await readMigrations(api)).toEqual(history);
  const reopened = await openSqliteDatabase(api);
  try {
    expect((await reopened.query('SELECT id FROM srijika_data_orders')).rows).toEqual([
      { id: order },
    ]);
  } finally {
    await reopened.close();
  }
  const again = await applyArchiveUpgrade(b, 'upgrade.sjm', plan.planId!, { version: '1.0.1' });
  if (!('recoveryId' in again) || !again.recoveryId) throw new Error('Expected a recovery ID.');
  await writeFile(
    join(api, 'src/features/orders/orders.resource.ts'),
    "export default {id:'orders',fields:{id:{type:'uuid',primary:true},note:{type:'text'}},operations:{read:{policy:'public'}}};\n",
  );
  await planBackendMigration(api);
  expect((await planModuleRecovery(b, again.recoveryId)).blockers).toContain(
    'Migration history changed. Prepare a separate database recovery plan.',
  );
});

it('rejects edited installed metadata even when all managed source hashes still match', async () => {
  const { b } = await fixture();
  const install = await planArchiveInstall(b, archive);
  await applyArchiveInstall(b, archive, install.planId!);
  const { receipt } = verifyArchive(await readFile(join(b, archive), 'utf8'));
  const approved = await planArchiveUpgrade(b, archive);
  expect(approved.unchanged).toBe(true);
  for (const edit of [{ version: '2.0.0' }, { permissions: ['orders.read', 'orders.write'] }]) {
    const changed = { ...receipt, manifest: { ...receipt.manifest, ...edit } };
    await writeFile(join(b, install.record), JSON.stringify(changed) + '\n');
    await expect(planArchiveUpgrade(b, archive)).rejects.toThrow(/does not match its receipt/);
    await expect(applyArchiveUpgrade(b, archive, approved.planId!)).rejects.toThrow(/receipt/);
  }
});

it('blocks recovery after a new consumer pins the upgraded version', async () => {
  const { b, add } = await fixture();
  const install = await planArchiveInstall(b, archive);
  await applyArchiveInstall(b, archive, install.planId!);
  const { receipt, contents } = verifyArchive(await readFile(join(b, archive), 'utf8'));
  const manifest = { ...receipt.manifest, version: '1.0.1' };
  const patch = serialize({ feature, manifest, notices: receipt.notices }, contents);
  await writeFile(join(b, 'patch.sjm'), patch.source);
  const upgrade = await planArchiveUpgrade(b, 'patch.sjm');
  const applied = await applyArchiveUpgrade(b, 'patch.sjm', upgrade.planId!);
  if (!('recoveryId' in applied) || !applied.recoveryId) throw new Error('Expected a recovery ID.');
  const approved = await planModuleRecovery(b, applied.recoveryId);
  expect(approved.planId).toBeTruthy();
  await add('invoices', {
    ...metadata,
    name: 'invoices',
    dependencies: [{ name: metadata.name, version: manifest.version }],
  });
  const second = await planArchiveInstall(b, 'invoices.sjm');
  await applyArchiveInstall(b, 'invoices.sjm', second.planId!);
  const blocked = await planModuleRecovery(b, applied.recoveryId);
  expect(blocked.blockers.join(' ')).toContain('Review dependency pins');
  expect(blocked.planId).toBeUndefined();
  await expect(applyModuleRecovery(b, applied.recoveryId, approved.planId!)).rejects.toThrow(
    /blocked/,
  );
  expect(await readFile(join(b, install.record), 'utf8')).toBe(
    JSON.stringify(patch.receipt) + '\n',
  );
});

it('checks every byte and rejects even rehashed unsafe paths and hooks before writing', async () => {
  const { b } = await fixture();
  const path = join(b, archive),
    original = await readFile(path, 'utf8');
  const plan = await planArchiveInstall(b, archive);
  await expect(planArchiveInstall(b, archive, { sha256: '0'.repeat(64) })).rejects.toThrow(
    /digest/,
  );
  const { receipt, contents } = verifyArchive(original);
  const { feature: owner, manifest, notices } = receipt;
  function renamed(path: string) {
    const files = manifest.files.map((file, i) => (i ? file : { ...file, path }));
    return serialize({ feature: owner, manifest: { ...manifest, files }, notices }, contents)
      .source;
  }
  const scripted = { ...manifest, scripts: { install: 'run' } };
  for (const bad of [
    serialize({ feature: owner, manifest: scripted, notices }, contents).source,
    serialize({ feature: owner, manifest, notices: [] }, contents).source,
    original.replace('primary:true', 'primary:false'),
    original.replace('orders.read', 'orders.write'),
    original.replace('Copyright', 'Replaced'),
    original.replace('"format":1', '"format":1,"scripts":{"install":"run"}'),
    original.replace('"format":1', '"format":1,"format":1'),
    original + '\n',
    renamed('../outside.ts'),
    renamed('/absolute.ts'),
    renamed('C:/outside.ts'),
    renamed(feature + '/../escape.ts'),
    renamed(feature + '/package.json'),
    renamed('api/src/other/file.ts'),
    renamed(feature + '/node_modules/run.ts'),
    renamed(feature + '/empty.md/child.md'),
  ]) {
    await writeFile(path, bad);
    await expect(applyArchiveInstall(b, archive, plan.planId!)).rejects.toThrow(
      /Invalid portable archive/,
    );
    expect(await readdir(join(b, 'api/src/features'))).toEqual([]);
  }
  await writeFile(path, original);
  await writeFile(join(b, 'api/src/features/orders'), 'caller-owned');
  expect((await planArchiveInstall(b, archive)).blockers).toContain(
    'The destination feature already exists.',
  );
  await expect(applyArchiveInstall(b, archive, plan.planId!)).rejects.toThrow(/stale/);
  expect(await readFile(join(b, feature), 'utf8')).toBe('caller-owned');
});

it('refuses symlinked ancestors and archive substitution between preview and apply', async () => {
  const { a, b, add } = await fixture();
  const plan = await planArchiveInstall(b, archive);
  await add('invoices', { ...metadata, name: 'invoices' });
  await copyFile(join(b, 'invoices.sjm'), join(b, archive));
  await expect(applyArchiveInstall(b, archive, plan.planId!)).rejects.toThrow(/stale/);
  await copyFile(join(a, archive), join(b, archive));
  await symlink(join(a, archive), join(b, 'link.sjm'));
  await expect(planArchiveInstall(b, 'link.sjm')).rejects.toThrow(/symbolic link/);
  await rm(join(b, 'link.sjm'));
  await rm(join(b, 'api/src/features'), { recursive: true });
  await symlink(join(a, 'api/src/features'), join(b, 'api/src/features'), 'dir');
  await expect(applyArchiveInstall(b, archive, plan.planId!)).rejects.toThrow(/symbolic link/);
  await expect(packFeature(a, feature, 'wrong', 'release.json', '../outside.sjm')).rejects.toThrow(
    /relative/,
  );
});

it('checks exact dependencies and required bindings against verified local receipts', async () => {
  const { b, add } = await fixture();
  await add('invoices', {
    ...metadata,
    name: 'invoices',
    dependencies: [{ name: metadata.name, version: '1.0.0' }],
    targets: [{ target: 'typescript', requires: ['queue'] }],
  });
  const path = 'invoices.sjm';
  const blocked = await planArchiveInstall(b, path);
  expect(blocked.blockers.join(' ')).toMatch(/missing/);
  expect(blocked.planId).toBeUndefined();
  const orders = await planArchiveInstall(b, archive);
  await applyArchiveInstall(b, archive, orders.planId!);
  expect((await planArchiveInstall(b, path)).blockers.join(' ')).toMatch(/queue/);
  const options = { bindings: ['queue'] };
  const approved = await planArchiveInstall(b, path, options);
  expect(approved.blockers).toEqual([]);
  await applyArchiveInstall(b, path, approved.planId!, options);
  await add('returns', {
    ...metadata,
    name: 'returns',
    dependencies: [{ name: metadata.name, version: '2.0.0' }],
  });
  expect((await planArchiveInstall(b, 'returns.sjm', options)).blockers.join(' ')).toMatch(
    /found 1.0.0/,
  );
});

it('rolls back exact bytes when recording the install fails and allows a clean retry', async () => {
  const { b } = await fixture();
  const preview = await planArchiveInstall(b, archive);
  const fs = await SrijikaProjectFileSystem.open(b);
  const inspect = fs.inspectDirectory.bind(fs);
  const open = vi.spyOn(SrijikaProjectFileSystem, 'open').mockResolvedValueOnce(fs);
  const mock = vi.spyOn(fs, 'inspectDirectory').mockImplementation(async (path) => {
    if (path === 'api/srijika.portable') throw new Error('Receipt unavailable');
    return inspect(path);
  });
  try {
    await expect(applyArchiveInstall(b, archive, preview.planId!)).rejects.toThrow(
      /Receipt unavailable/,
    );
  } finally {
    mock.mockRestore();
    open.mockRestore();
  }
  expect(await readdir(join(b, 'api/src/features'))).toEqual([]);
  expect(await applyArchiveInstall(b, archive, preview.planId!)).toEqual(preview);
});

it('serializes concurrent approvals targeting one feature with disjoint files', async () => {
  const { a, b } = await fixture();
  for (const dir of [a, b])
    await writeFile(
      join(dir, 'srijika.workspace.json'),
      JSON.stringify({ version: 3, apps: [{ id: 'web', root: 'web', kind: 'react' }] }),
    );
  for (const dir of [a, b]) {
    await mkdir(join(dir, 'web'));
    await writeFile(join(dir, 'web/srijika.config.json'), '{}');
  }
  const path = 'web/src/features/orders';
  const plans = [];
  for (const name of ['one', 'two']) {
    await mkdir(join(a, path), { recursive: true });
    await writeFile(join(a, path, name + '.ts'), 'export {};');
    await writeFile(join(a, 'release.json'), JSON.stringify({ ...metadata, name }));
    const preview = await planFeatureExport(a, path);
    const file = name + '.sjm';
    await packFeature(a, path, preview.planId!, 'release.json', file);
    await copyFile(join(a, file), join(b, file));
    plans.push({ file, id: (await planArchiveInstall(b, file)).planId! });
    await rm(join(a, path), { recursive: true });
  }
  const results = await Promise.allSettled(
    plans.map(({ file, id }) => applyArchiveInstall(b, file, id)),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await readdir(join(b, path))).toHaveLength(1);
  expect(await readdir(join(b, 'web/srijika.portable'))).toHaveLength(1);
});
