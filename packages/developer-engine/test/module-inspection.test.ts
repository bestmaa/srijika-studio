import {
  link,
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
import { afterEach, expect, it } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';
import { resource } from '../src/backend/modules/definition.js';
import { digest } from '../src/backend/modules/files.js';
import { applyModules, planModules } from '../src/backend/modules/index.js';
import { inspectInstalledModules } from '../src/backend/modules/lifecycle/inspection.js';
import { goModules } from '../src/backend/modules/native-go.js';
import { state } from '../src/backend/modules/planner.js';
import { definition as settings } from '../src/backend/modules/settings.js';
import { choiceFile, workspaceChoice } from '../src/backend/workspace-choice.js';
import { createServiceWorkspace } from '../src/backend/workspace.js';

const roots: string[] = [];
const lock = 'srijika.modules.json';
const handler = 'src/shared/modules/settings/index.ts';
async function temp() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-inspection-')));
  roots.push(root);
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function install(root: string, options = {}) {
  const plan = await planModules(root, 'settings', options);
  await applyModules(root, 'settings', plan.planId, options);
}

async function standalone() {
  const root = await temp();
  await initializeBackend(root, 'sqlite');
  await install(root);
  return root;
}

it('distinguishes an uninitialized API from a project with no lock and creates nothing', async () => {
  const root = await temp();
  await expect(inspectInstalledModules(root)).rejects.toThrow(/init/);
  await initializeBackend(root, 'sqlite');
  const before = await readdir(root, { recursive: true });
  expect(await inspectInstalledModules(root)).toEqual({
    app: 'api',
    target: 'typescript',
    modules: [],
    files: [],
    retained: [],
  });
  expect(await readdir(root, { recursive: true })).toEqual(before);
  await expect(inspectInstalledModules(root, { app: 'unknown' })).rejects.toThrow(/Unknown API/);
});

it('reads a v1 TypeScript lock and reports only direct relationships and safe file statuses', async () => {
  const root = await standalone();
  const original = await readFile(join(root, lock), 'utf8');
  const data = state(original);
  expect(data.target).toBeUndefined();
  const missing = 'src/shared/modules/settings/schema.ts';
  const local = 'throw new Error("synthetic-source-marker");\n';
  await writeFile(join(root, handler), local);
  await rm(join(root, missing));
  await writeFile(join(root, '.env'), 'DATABASE_URL=synthetic-credential-marker\n');
  const report = await inspectInstalledModules(root);
  expect(report.target).toBe('typescript');
  expect(report.modules).toMatchObject([
    { name: 'auth', version: 2, dependencies: [], consumers: ['roles'] },
    { name: 'roles', version: 2, dependencies: ['auth'], consumers: ['settings'] },
    { name: 'settings', version: 1, dependencies: ['roles'], consumers: [] },
  ]);
  expect(report.files).toEqual(
    Object.keys(data.files)
      .sort()
      .map((path) => ({
        path,
        status: path === handler ? 'edited' : path === missing ? 'missing' : 'unchanged',
      })),
  );
  const output = JSON.stringify(report);
  expect(output).not.toMatch(/synthetic-|DATABASE_URL|\.env|[0-9a-f]{64}/);
  expect(output).not.toContain(root);
  expect(await readFile(join(root, lock), 'utf8')).toBe(original);
  expect(await readFile(join(root, handler), 'utf8')).toBe(local);
  await expect(readFile(join(root, missing))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('requires the workspace API and accepts the tracked page of its selected dashboard', async () => {
  const root = join(await temp(), 'workspace');
  await createServiceWorkspace(root, 'sqlite', ['dashboard']);
  await install(root, { app: 'api', ui: 'dashboard' });
  await expect(inspectInstalledModules(root)).rejects.toThrow(/--app/);
  await expect(inspectInstalledModules(root, { app: 'dashboard' })).rejects.toThrow(/Unknown API/);
  const options = { app: 'api' };
  const report = await inspectInstalledModules(root, options);
  expect(report.app).toBe('api');
  const page = 'apps/dashboard/app/modules/settings/page.tsx';
  expect(report.files).toContainEqual({ path: page, status: 'unchanged' });
  expect(report.files).toContainEqual({ path: 'apps/api/' + handler, status: 'unchanged' });
  const file = join(root, 'apps/api', lock);
  const data = state(await readFile(file, 'utf8'));
  data.files['apps/other/app/modules/settings/page.tsx'] = data.files[page]!;
  await writeFile(file, JSON.stringify(data));
  await expect(inspectInstalledModules(root, options)).rejects.toThrow(/unexpected path/i);
});

it('identifies a Go project with built-in identity and editable native handlers offline', async () => {
  const root = await temp();
  await initializeBackend(root, 'sqlite');
  await writeFile(join(root, 'go.mod'), 'module example.org/sample\n');
  await expect(inspectInstalledModules(root)).rejects.toThrow(/explicit target/);
  const choice = workspaceChoice({
    target: 'go',
    database: 'sqlite',
    apps: ['admin'],
    auth: 'builtin',
  });
  await writeFile(join(root, choiceFile), JSON.stringify(choice));
  const files: Record<string, string> = {};
  const base = 'src/shared/modules/settings/';
  await mkdir(join(root, base), { recursive: true });
  for (const [name, source] of Object.entries(goModules['settings']!)) {
    files[base + name] = digest(source);
    await writeFile(join(root, base, name), source);
  }
  const declaration = 'src/features/settings/settings.resource.ts';
  files[declaration] = digest(resource('settings', settings.resources['settings']!));
  const data = { version: 1, target: 'go', modules: { auth: 2, roles: 2, settings: 1 }, files };
  await writeFile(join(root, lock), JSON.stringify(data));
  const report = await inspectInstalledModules(root);
  expect(report.target).toBe('go');
  expect(report.modules.map((item) => item.name)).toEqual(['auth', 'roles', 'settings']);
  expect(report.files).toContainEqual({ path: declaration, status: 'missing' });
  expect(
    report.files.some((file) => file.path.endsWith('.go') && file.status === 'unchanged'),
  ).toBe(true);
  await writeFile(join(root, lock), JSON.stringify({ ...data, target: 'rust' }));
  await expect(inspectInstalledModules(root)).rejects.toThrow(/target does not match/);
});

it('rejects malformed locks, incomplete dependency chains and stale ownership before reading files', async () => {
  const root = await standalone();
  const file = join(root, lock);
  const data = state(await readFile(file, 'utf8'));
  const invalid = async (patch: object, message: RegExp) => {
    await writeFile(file, JSON.stringify({ ...data, ...patch }));
    await expect(inspectInstalledModules(root)).rejects.toThrow(message);
  };
  await writeFile(file, '{');
  await expect(inspectInstalledModules(root)).rejects.toThrow(/Invalid srijika.modules.json/);
  await invalid({ modules: {}, files: {} }, /empty/i);
  await invalid({ modules: { settings: 1 } }, /dependency/);
  await invalid({ modules: { ...data.modules, settings: 99 } }, /version/);
  await invalid({ files: { [handler]: 'invalid' } }, /Invalid srijika.modules.json/);
  await invalid({ files: {} }, /missing/i);
  await invalid({ files: { ...data.files, [handler]: digest('stale') } }, /stale/i);
  for (const path of ['../outside.ts', '.env', '/outside.ts', 'src/shared/modules/other.ts']) {
    await invalid({ files: { ...data.files, [path]: digest('unowned') } }, /unexpected path/i);
    await expect(planModules(root, 'reporting')).rejects.toThrow(/unexpected path/i);
  }
});

it.each([lock, handler])('rejects multiple hard links and directories at %s', async (path) => {
  const root = await standalone();
  const tracked = join(root, path);
  await link(tracked, join(root, 'alias'));
  await expect(inspectInstalledModules(root)).rejects.toThrow(/hard.link/i);
  await rm(tracked);
  await mkdir(tracked);
  await expect(inspectInstalledModules(root)).rejects.toThrow(/regular file/);
});

it.skipIf(process.platform === 'win32')(
  'rejects symbolic links to files outside the project',
  async () => {
    const root = await standalone();
    const outside = join(await temp(), 'outside.ts');
    await writeFile(outside, 'external marker');
    await rm(join(root, handler));
    await symlink(outside, join(root, handler));
    await expect(inspectInstalledModules(root)).rejects.toThrow(/symbolic link/);
    await rm(join(root, lock));
    await symlink(outside, join(root, lock));
    await expect(inspectInstalledModules(root)).rejects.toThrow(
      /srijika.modules.json.*symbolic link/,
    );
  },
);
