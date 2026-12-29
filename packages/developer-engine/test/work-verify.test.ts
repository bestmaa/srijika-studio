import {
  appendFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { writeSrijikaProject } from '@srijika/project-scaffold';
import { resource, text } from '../src/backend/modules/definition.js';
import { initializeBackend } from '../src/backend/database.js';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import {
  applyProductRepair,
  previewProductRepair,
  verifyProductWork,
} from '../src/work-verify/index.js';

async function directory() {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'work-verification-')));
  onTestFinished(() => rm(home, { recursive: true, force: true }));
  return home;
}

const owner = 'public/src/features/move/';
const file = owner + 'play.js';
async function browser(root: string, extension = '.js') {
  await mkdir(join(root, owner), { recursive: true });
  await mkdir(join(root, 'tests'), { recursive: true });
  const files = {
    'srijika.browser.json': '{"version":1}',
    'public/index.html': '<script type="module" src="./src/main.js"></script>',
    'public/src/main.js': "import './features/move/play.js';",
    [file]: "import { step } from './step" + extension + "';\r\nexport const start = step(1);\r\n",
    [owner + 'step.js']: 'export function step(n) { return n+1; }',
    'tests/move.test.mjs':
      "import '../public/src/features/move/play.js';\nthrow new Error('Test execution is outside the compiler.');",
    'tests/extra.test.mjs': 'export {};',
  };
  for (const [path, text] of Object.entries(files)) await writeFile(join(root, path), text);
}

it('selects impacted tests without execution and requires full checks on incomplete impact', async () => {
  const root = await directory();
  await browser(root);
  const result = await verifyProductWork(root, [owner + 'step.js']);
  expect(result).toMatchObject({
    ok: true,
    scope: 'affected',
    tests: ['tests/move.test.mjs'],
    testsExecuted: false,
  });
  for (const changed of [
    undefined,
    [],
    ['missing.js'],
    ['../escape.js'],
    ['srijika.browser.json'],
  ]) {
    expect(await verifyProductWork(root, changed)).toMatchObject({
      ok: true,
      scope: 'full',
      tests: ['tests/extra.test.mjs', 'tests/move.test.mjs'],
    });
  }
  await appendFile(join(root, file), 'const broken = ;');
  const failed = await verifyProductWork(root);
  expect(failed.ok).toBe(false);
  expect(failed.checks[0]).toMatchObject({
    name: 'browser',
    ok: false,
    diagnostics: [{ file, line: 3 }],
  });
  expect((await previewProductRepair(root)).planId).toBeNull();
});

it('repairs one confirmed import, rechecks sources and preserves line endings and manual edits', async () => {
  const root = await directory();
  await browser(root, '');
  const source = join(root, file);
  const read = () => readFile(source, 'utf8');
  const before = await read();
  const stale = await previewProductRepair(root);
  expect(stale).toMatchObject({ proof: { ok: false }, files: [file] });
  expect(stale.diff).toContain(
    "-import { step } from './step';\n+import { step } from './step.js';",
  );
  expect(await read()).toBe(before);
  await appendFile(source, '// Local notes\r\n');
  await expect(applyProductRepair(root, stale.planId!)).rejects.toThrow('Stale');
  const reviewed = await previewProductRepair(root);
  expect(reviewed.planId).not.toBe(stale.planId);
  const proof = await applyProductRepair(root, reviewed.planId!);
  expect(proof).toMatchObject({ ok: true, scope: 'full' });
  expect(await read()).toBe(before.replace('./step', './step.js') + '// Local notes\r\n');
  await expect(applyProductRepair(root, reviewed.planId!)).rejects.toThrow('Stale');
  expect((await previewProductRepair(root)).planId).toBeNull();
});

it('binds approval to the checkout, source graph and disclosure policy', async () => {
  const home = await directory(),
    root = join(home, 'one'),
    other = join(home, 'two');
  await browser(root, '');
  await browser(other, '');
  const plan = await previewProductRepair(root);
  await expect(applyProductRepair(other, plan.planId!)).rejects.toThrow('Stale');
  await appendFile(join(root, owner + 'step.js'), '\n// Manual edit');
  await expect(applyProductRepair(root, plan.planId!)).rejects.toThrow('Stale');
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: [file] }),
  );
  const privatePlan = await previewProductRepair(root);
  expect(privatePlan).toMatchObject({ files: [], diff: '', planId: null });
  expect(JSON.stringify(privatePlan)).not.toContain(file);
  await expect(applyProductRepair(root, plan.planId!)).rejects.toThrow('unsafe');
});

it('refuses ambiguous targets, hard links, symlinks and multiple diagnostics', async () => {
  const home = await directory();
  for (const mode of ['ambiguous', 'linked', 'symlink', 'multiple']) {
    const root = join(home, mode);
    await browser(root, '');
    if (mode === 'ambiguous') await writeFile(join(root, owner + 'step.mjs'), 'export {};');
    if (mode === 'linked') await link(join(root, file), join(home, 'copy'));
    if (mode === 'symlink') {
      await symlink(join(home, 'linked'), join(root, 'outside'), 'junction');
      if (process.platform !== 'win32') await symlink(join(home, 'copy'), join(root, 'outside.js'));
    }
    if (mode === 'multiple') await appendFile(join(root, file), "import './another';");
    const initial = await readFile(join(root, file), 'utf8');
    const preview = await previewProductRepair(root);
    expect(preview.planId, mode).toBeNull();
    await expect(applyProductRepair(root, 'untrusted')).rejects.toThrow('unsafe');
    expect(await readFile(join(root, file), 'utf8')).toBe(initial);
  }
});

it('propagates backend, React and browser failures through a mixed workspace', async () => {
  const root = await directory(),
    web = join(root, 'web'),
    api = join(root, 'api'),
    board = join(root, 'board');
  await writeSrijikaProject(web, { projectName: 'web', displayName: 'Web' });
  await mkdir(api);
  await initializeBackend(api, 'sqlite');
  await mkdir(join(api, 'src/features/orders'), { recursive: true });
  await writeFile(
    join(api, 'src/features/orders/orders.resource.ts'),
    resource('orders', { item: text }),
  );
  await browser(board);
  await writeFile(
    join(root, 'srijika.workspace.json'),
    JSON.stringify({
      version: 3,
      apps: [
        { id: 'web', root: 'web', kind: 'react' },
        { id: 'api', root: 'api', kind: 'api' },
        { id: 'board', root: 'board', kind: 'browser' },
      ],
    }),
  );
  const report = await verifyProductWork(root);
  expect(report.ok, JSON.stringify(report)).toBe(true);
  expect(report.checks.map((row) => row.name)).toEqual(
    expect.arrayContaining(['web / visual', 'api / contracts', 'board / browser']),
  );
  await appendFile(join(web, 'src/App.tsx'), '\nconst broken = ;');
  await appendFile(join(board, file), 'const invalid = ;');
  await writeFile(join(api, 'src/features/orders/orders.resource.ts'), 'export default {};');
  const failed = await verifyProductWork(root);
  expect(failed.ok).toBe(false);
  expect(failed.checks.filter((row) => !row.ok).map((row) => row.name)).toEqual(
    expect.arrayContaining(['web / syntax', 'api / contracts', 'board / browser']),
  );
}, 30000);

it('checks every app and falls back to full for a service workspace', async () => {
  const root = join(await directory(), 'service');
  await createServiceWorkspace(root, 'sqlite', ['admin']);
  const proof = await verifyProductWork(root, ['apps/api/src/features/change.ts']);
  expect(proof.ok, JSON.stringify(proof)).toBe(true);
  expect(proof.scope).toBe('full');
  expect(proof.checks.map((check) => check.name)).toEqual(
    expect.arrayContaining(['apps/api / contracts', 'apps/admin / syntax']),
  );
  await writeFile(join(root, 'apps/admin/broken.ts'), 'export const unavailable = ;');
  expect((await verifyProductWork(root)).ok).toBe(false);
}, 30000);
