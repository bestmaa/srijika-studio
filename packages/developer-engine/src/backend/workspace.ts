import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import ts from 'typescript';
import { choiceFile, workspaceChoice, type WorkspaceChoice } from './workspace-choice.js';
import { starterFiles, generateNative, identityTables } from './workspace-starter.js';
import { inspectBackendArchitecture } from './architecture-only.js';
import { windowsDeviceName } from './generation-model.js';
import { resource, text, relation } from './modules/definition.js';
import { planModules, applyModules } from './modules/index.js';
import { adminTemplates } from './admin-templates.js';
import { basename, dirname, isAbsolute, relative, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
} from '../project-filesystem.js';
import { SRIJIKA_PACKAGE_VERSION, findSrijikaWorkspaceRoot } from '../workspace.js';
import { inspectBackend } from './compiler.js';
import { initializeBackend, type DatabaseDriver } from './database.js';
import { exportBackend } from './export.js';

export interface ServiceApp {
  id: string;
  kind: 'api' | 'admin' | 'next';
  root: string;
  host: string;
  mount: string;
  service?: string;
}
export interface ServiceWorkspace {
  version: 2;
  packageManager: 'pnpm';
  apps: ServiceApp[];
}
const filename = 'srijika.workspace.json';
const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const namePattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const safeId = (id: string) => typeof id === 'string' && namePattern.test(id) && id.length <= 64;
export function validateServiceWorkspace(w: ServiceWorkspace) {
  if (
    w.version !== 2 ||
    w.packageManager !== 'pnpm' ||
    !Array.isArray(w.apps) ||
    w.apps.length > 128
  )
    throw new Error('Invalid service workspace.');
  const ids = new Set<string>(),
    mounts = new Set<string>();
  for (const app of w.apps) {
    if (
      !safeId(app.id) ||
      app.root !== 'apps/' + app.id ||
      ids.has(app.id) ||
      !['api', 'next', 'admin'].includes(app.kind)
    )
      throw new Error('Invalid or duplicate app identity.');
    if (
      !/^(?:[a-z0-9]+(?:[.-][a-z0-9]+)*)$/u.test(app.host) ||
      !/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/u.test(app.mount) ||
      mounts.has(app.host + app.mount)
    )
      throw new Error('Invalid or conflicting host and mount.');
    ids.add(app.id);
    mounts.add(app.host + app.mount);
  }
  const apis = w.apps.filter((a) => a.kind === 'api');
  if (
    apis.length !== 1 ||
    apis[0]!.mount !== '/api' ||
    w.apps.some((a) => a.kind !== 'api' && a.service !== apis[0]!.id)
  )
    throw new Error('Each frontend must bind to the declared API.');
}

const dashboardDependencies = {
  '@workspace/api-client': 'workspace:*',
  next: '16.4.5',
  react: '19.2.8',
  'react-dom': '19.2.8',
};

// Check only new directories so older workspaces remain readable.
function frontend(id: string): ServiceApp {
  if (!safeId(id) || id === 'api') throw new Error('Use a unique dashboard ID in kebab-case.');
  if (
    windowsDeviceName.test(id) ||
    id === 'constructor' ||
    Object.hasOwn(dashboardDependencies, id)
  )
    throw new Error('Reserved dashboard name: ' + id + '. Choose a different name.');
  return {
    id,
    kind: id === 'admin' ? 'admin' : 'next',
    root: 'apps/' + id,
    service: 'api',
    host: 'localhost',
    mount: id === 'storefront' ? '/' : '/' + id,
  };
}

async function writeFiles(root: string, files: Record<string, string>) {
  for (const [file, content] of Object.entries(files)) {
    if (
      file.split('/').some((part) => !part || part === '.' || part === '..' || /[\\:]/u.test(part))
    )
      throw new Error('Expected a relative workspace file.');
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), content, { flag: 'wx' });
  }
}

function dashboardFiles(app: ServiceApp, builtin = false): Record<string, string> {
  const files: Record<string, string> = {
    'package.json': json({
      name: app.id,
      private: true,
      type: 'module',
      scripts: { dev: 'next dev', build: 'next build', start: 'next start' },
      dependencies: dashboardDependencies,
    }),
    'next.config.mjs':
      'export default { basePath: ' + JSON.stringify(app.mount === '/' ? '' : app.mount) + ' };\n',
    'app/layout.jsx':
      'export default function Layout({children}) { return <html lang="en"><body>{children}</body></html>; }\n',
    'app/page.jsx':
      "import { createClient } from '@workspace/api-client';\nexport const dynamic = 'force-dynamic';\nexport default async function Page(){\n  const client=createClient({baseUrl:process.env.API_ORIGIN ?? 'http://127.0.0.1:3000',headers:()=>({Authorization:'Bearer '+(process.env.ORDERS_READ_TOKEN??'')})});\n  const {data}=await client.orders.list();\n  return <main><h1>" +
      app.id +
      '</h1><ul>{data.map(order=><li key={order.id}>{order.note ?? order.id}</li>)}</ul></main>;\n}\n',
  };
  if (app.kind === 'admin') {
    delete files['app/page.jsx'];
    Object.assign(files, adminTemplates);
    files['lib/mode.js'] = 'export const builtin = ' + String(builtin) + ';\n';
    files['next.config.mjs'] = [
      "import {readFileSync} from 'node:fs';",
      "const workspace=JSON.parse(readFileSync(new URL('../../srijika.workspace.json',import.meta.url),'utf8'));",
      "const admin=workspace.apps.find(app=>app.id==='admin');",
      'const mount=admin.mount;',
      "if(!/^\\/(?:[a-z0-9-]+(?:\\/[a-z0-9-]+)*)?$/.test(mount)||workspace.apps.some(a=>a.id!==admin.id&&a.host===admin.host&&a.mount===mount))throw new Error('Invalid or conflicting admin mount.');",
      "const basePath=mount==='/'?'':mount;",
      'export default {basePath,env:{NEXT_PUBLIC_ADMIN_BASE:basePath}};',
      '',
    ].join('\n');
  }
  return files;
}

export async function createServiceWorkspace(
  target: string,
  driver: DatabaseDriver,
  frontends: string[],
  auth: 'builtin' | 'custom' = 'builtin',
) {
  return createConfiguredWorkspace(
    target,
    workspaceChoice({
      database: driver,
      apps: frontends,
      auth: frontends.includes('admin') ? auth : 'custom',
    }),
    {},
  );
}

export async function createConfiguredWorkspace(
  target: string,
  input: WorkspaceChoice,
  files: Record<string, string>,
) {
  const choice = workspaceChoice(input, true);
  const frontends = choice.apps;
  const builtin = choice.auth === 'builtin';
  const native = choice.target !== 'typescript';
  const standalone = choice.mode === 'architecture-only';
  const prepared = starterFiles(choice, files);
  const absolute = resolve(target);
  const parent = await SrijikaProjectFileSystem.open(dirname(absolute));
  await assertMissing(absolute);
  const workspace: ServiceWorkspace = {
    version: 2,
    packageManager: 'pnpm',
    apps: [
      { id: 'api', kind: 'api', root: 'apps/api', host: 'localhost', mount: '/api' },
      ...frontends.map(frontend),
    ],
  };
  validateServiceWorkspace(workspace);
  const tmp = await mkdtemp(join(parent.root, '.srijika-workspace-'));
  try {
    await writeFiles(tmp, {
      [filename]: json(workspace),
      'package.json': json({
        name: 'service-workspace',
        private: true,
        packageManager: 'pnpm@11.18.0',
      }),
      'pnpm-workspace.yaml': `packages:\n  - 'apps/*'\n  - 'packages/*'\nminimumReleaseAgeExclude:\n  - '@srijika/cli@${SRIJIKA_PACKAGE_VERSION}'\n`,
      '.gitignore':
        'node_modules/\n.next/\n.srijika/\n.env\n.env.local\n' +
        (choice.target === 'python'
          ? '__pycache__/\n.venv/\n*.pyc\n'
          : native
            ? 'target/\n/orders\n/orders.exe\n'
            : ''),
      [choiceFile]: json(choice),
      ...prepared,
    });
    const api = join(tmp, 'apps/api');
    if (choice.database !== 'none') await initializeBackend(api, choice.database);
    for (const app of workspace.apps.filter((a) => a.kind !== 'api'))
      await writeFiles(join(tmp, app.root), dashboardFiles(app, builtin));
    if (builtin && !native) {
      const options = { app: 'api' };
      const plan = await planModules(tmp, 'audit', options);
      await applyModules(tmp, 'audit', plan.planId, options);
      await writeFiles(api, {
        'src/features/recoverykeys/recoverykeys.resource.ts': resource('recoverykeys', {
          account: { ...relation('accounts'), unique: true },
          digest: text,
        }),
      });
    }
    if (native && builtin) await writeFiles(api, identityTables());
    if (standalone) {
      const report = await inspectBackendArchitecture(api, choice.target);
      if (report.diagnostics.length)
        throw new Error(report.diagnostics.map((d) => d.file + ' ' + d.message).join('\n'));
    } else {
      if (native) await generateNative(api, choice.target);
      const exported = await exportBackend(api, undefined, { target: choice.target });
      const files: Record<string, string> = {
        'package.json': json({
          name: '@workspace/api-client',
          private: true,
          type: 'module',
          exports: { '.': { types: './client.d.mts', import: './client.mjs' } },
        }),
      };
      for (const name of exported.files)
        files[name] = await readFile(join(api, exported.directory, name), 'utf8');
      await writeFiles(join(tmp, 'packages/api-client'), files);
    }

    await assertMissing(absolute);
    await rename(tmp, absolute);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  return { root: absolute, workspace };
}

async function assertMissing(path: string) {
  try {
    await lstat(path);
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return;
    throw e;
  }
  throw new Error('Destination already exists: ' + basename(path));
}

export async function serviceWorkspaceAt(start: string) {
  return inspectServiceWorkspace(start);
}

async function inspectServiceWorkspace(start: string, adding?: string) {
  let root: string;
  try {
    root = await findSrijikaWorkspaceRoot(start);
  } catch {
    return null;
  }
  const fs = await SrijikaProjectFileSystem.open(root);
  const workspace = JSON.parse(
    (await fs.readText(filename, 256 * 1024)).source,
  ) as ServiceWorkspace;
  if (workspace.version !== 2) return null;
  validateServiceWorkspace(workspace);
  for (const app of workspace.apps) {
    await fs.inspectDirectory(app.root);
    await fs.inspectRegularFile(app.root + '/package.json');
    if (app.kind === 'api') continue;
    const manifest = JSON.parse(
      (await fs.readText(app.root + '/package.json', 256 * 1024)).source,
    ) as { dependencies?: Record<string, string> };
    if (manifest.dependencies?.['@workspace/api-client'] !== 'workspace:*')
      throw new Error('Missing public client dependency for ' + app.id + '.');
    const dependencies = manifest.dependencies;
    if (adding && Object.hasOwn(dependencies, adding))
      throw new Error('Dashboard name conflicts with a dependency of ' + app.id + ': ' + adding);
    if (workspace.apps.some((other) => Object.hasOwn(dependencies, other.id)))
      throw new Error('Apps must share their public client package.');
    const files = await fs.walkFiles([app.root], {
      maximumFiles: 4096,
      ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
      allowIgnoredDirectorySymlinks: true,
      acceptFile: (name) => /\.[cm]?[jt]sx?$/u.test(name),
    });
    for (const file of files) {
      const source = (await fs.readText(file.relativePath, 1024 * 1024)).source;
      for (const imp of ts.preProcessFile(source, true, true).importedFiles) {
        const name = imp.fileName;
        if (!name.startsWith('.') && !isAbsolute(name)) continue;
        const path = relative(
          join(root, app.root),
          resolve(dirname(file.absolutePath), name),
        ).replaceAll('\\', '/');
        if (path === '..' || path.startsWith('../') || isAbsolute(path))
          throw new Error(
            file.relativePath + ' must import shared code through a workspace package.',
          );
      }
    }
  }
  const choice = (await fs.isRegularFile(choiceFile))
    ? workspaceChoice(JSON.parse((await fs.readText(choiceFile, 64 * 1024)).source), true)
    : undefined;
  return { root, workspace, ...(choice && { choice }) };
}

export async function checkServiceWorkspace(start: string) {
  const entry = await serviceWorkspaceAt(start);
  if (!entry) throw new Error('Expected a service workspace.');
  const api = entry.workspace.apps.find((a) => a.kind === 'api')!;
  const root = join(entry.root, api.root);
  const result =
    entry.choice?.mode === 'architecture-only'
      ? await inspectBackendArchitecture(root, entry.choice.target)
      : await inspectBackend(root, entry.choice?.target);
  return { ...entry, diagnostics: result.diagnostics };
}

export async function addServiceDashboard(start: string, id: string) {
  const app = frontend(id);
  const entry = await inspectServiceWorkspace(start, id);
  if (!entry) throw new Error('Expected a service workspace.');
  const lock = join(entry.root, '.srijika-workspace.lock');
  await writeFile(lock, String(process.pid), { flag: 'wx' });
  try {
    const current = await inspectServiceWorkspace(entry.root, id);
    if (!current) throw new Error('Workspace changed.');
    const updated: ServiceWorkspace = {
      ...current.workspace,
      apps: [...current.workspace.apps, app],
    };
    validateServiceWorkspace(updated);
    const choice =
      current.choice &&
      workspaceChoice(
        {
          ...current.choice,
          apps: updated.apps.filter((a) => a.kind !== 'api').map((a) => a.id),
        },
        true,
      );
    const dest = join(entry.root, app.root);
    await assertMissing(dest);
    const tmp = await mkdtemp(join(entry.root, 'apps/.pending-'));
    const pending = join(entry.root, '.workspace-' + randomUUID() + '.tmp');
    const saved = pending + '.config';
    const rollback = pending + '.original';
    const config = join(entry.root, choiceFile);
    try {
      await writeFiles(tmp, dashboardFiles(app, choice?.auth === 'builtin'));
      if (choice) {
        await writeFile(saved, json(choice), { flag: 'wx' });
        await writeFile(rollback, await readFile(config), { flag: 'wx' });
      }
      await writeFile(pending, json(updated), { flag: 'wx' });
      await rename(tmp, dest);
      try {
        if (choice) await rename(saved, config);
        try {
          await rename(pending, join(entry.root, filename));
        } catch (error) {
          if (choice) await rename(rollback, config);
          throw error;
        }
      } catch (e) {
        await rm(dest, { recursive: true, force: true });
        throw e;
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
      await rm(pending, { force: true });
      await rm(saved, { force: true });
      await rm(rollback, { force: true });
    }
    return updated;
  } finally {
    await rm(lock);
  }
}
