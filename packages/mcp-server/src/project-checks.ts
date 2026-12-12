import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import {
  checkSrijikaArchitecture,
  checkSrijikaUiDiagnostics,
  inspectBackend,
  inspectBrowserProject,
  inspectBackendSetup,
  planModules,
  serviceWorkspaceAt,
  type SrijikaProjectFileSystem,
} from '@srijika/developer-engine';
import type { z } from 'zod/v4';
import type { checkInput, previewInput } from './context-schemas';

export const documentation = 'https://srijika.com/docs/context/';
export type Kind = 'react' | 'browser' | 'api' | 'workspace';
type Scope = { fs: SrijikaProjectFileSystem; kind: Kind };
type Finding = {
  group: 'visual' | 'code' | 'backend' | 'browser';
  file: string;
  line: number;
  column: number;
  code: string;
  severity: 'error' | 'warning';
  message: string;
};

async function apiRoot({ fs, kind }: Scope, app?: string) {
  if (kind === 'api') return { root: fs.root, prefix: '' };
  if (kind !== 'workspace') throw new Error('Select an initialized API or a service workspace.');
  if (!app) throw new Error('Select the API explicitly with app set to api.');
  const entry = await serviceWorkspaceAt(fs.root);
  const target = entry?.workspace.apps.find((item) => item.kind === 'api' && item.id === app);
  if (!target || entry?.root !== fs.root)
    throw new Error('Select a service workspace with an API app.');
  return { root: fs.resolve(target.root), prefix: target.root + '/' };
}

function pagination<T>(items: T[], { offset, limit }: { offset: number; limit: number }) {
  if (offset > items.length) throw new Error('Offset exceeds the number of results.');
  const next = offset + limit;
  return {
    total: items.length,
    offset,
    nextOffset: next < items.length ? next : null,
    truncated: next < items.length,
    items: items.slice(offset, next),
  };
}

export async function scopedChecks(scope: Scope, request: z.infer<typeof checkInput>) {
  const { fs, kind } = scope;
  const { profile, file, app } = request;
  const results: Finding[] = [];
  if (kind !== 'react' && profile === 'visual')
    throw new Error('Use the code profile for backend and browser projects.');
  if ((kind === 'react' || kind === 'browser') && app)
    throw new Error('Remove app for this project.');
  if (file) await fs.inspectRegularFile(file);
  let blocked = false;
  if (kind === 'browser') {
    const report = await inspectBrowserProject(fs.root);
    for (const { file, line, message } of report.diagnostics)
      results.push({
        group: 'browser',
        file,
        line,
        column: 1,
        message,
        code: 'srijika/browser',
        severity: 'error',
      });
  } else if (kind === 'react') {
    const [code, visual] = await Promise.all([
      profile === 'visual' ? null : checkSrijikaArchitecture(fs.root),
      profile === 'code' ? null : checkSrijikaUiDiagnostics(fs.root),
    ]);
    blocked = code?.adoption?.status === 'blocked';
    for (const [group, report] of [
      ['code', code],
      ['visual', visual],
    ] as const) {
      for (const d of report?.diagnostics ?? []) {
        results.push({
          group,
          file: relative(fs.root, fs.resolve(d.fileName)).replaceAll('\\', '/'),
          line: d.span.line,
          column: d.span.column,
          code: d.code,
          message: d.message,
          severity: d.severity,
        });
      }
    }
  } else {
    const { root, prefix } = await apiRoot(scope, app);
    if (file && !file.startsWith(prefix)) throw new Error('Choose a file inside the API app.');
    for (const item of (await inspectBackend(root)).diagnostics) {
      results.push({
        group: 'backend',
        file: prefix + item.file,
        line: item.line,
        column: item.column,
        code: item.code,
        message: item.message,
        severity: 'error',
      });
    }
  }
  const matches = results
    .filter((row) => !file || row.file === file)
    .map((row) => ({ ...row, message: row.message.replaceAll(fs.root, '.').slice(0, 1024) }));
  const revision = createHash('sha256')
    .update(JSON.stringify([kind, profile, app, file, blocked, matches]))
    .digest('hex');
  if (request.revision && revision !== request.revision)
    throw new Error('Diagnostics changed. Repeat the first page.');
  return {
    version: 1,
    kind,
    profile,
    revision,
    blocked,
    documentation,
    ...pagination(matches, request),
  };
}

export async function preview(scope: Scope, request: z.infer<typeof previewInput>) {
  const { app, ui, kind, expectedPlanId } = request;
  const { root } = await apiRoot(scope, app);
  function verify(planId: string) {
    if (expectedPlanId && planId !== expectedPlanId)
      throw new Error('Stale plan. Request a fresh preview before review.');
  }
  const info = { version: 1, kind, app: 'api', documentation };
  if (kind === 'module') {
    if (!request.module) throw new Error('Select a module for the preview.');
    const plan = await planModules(scope.fs.root, request.module, {
      app: 'api',
      ...(ui ? { ui } : {}),
    });
    verify(plan.planId);
    const changes = plan.files.map(({ path, status, edited }) => ({ path, status, edited }));
    return {
      ...info,
      planId: plan.planId,
      driver: plan.migration.driver,
      modules: plan.modules,
      resources: plan.migration.resources,
      warnings: plan.migration.warnings,
      registration: plan.registration,
      ...pagination(changes, request),
    };
  }
  if (request.module || ui) throw new Error('Remove module and ui for setup previews.');
  const plan = await inspectBackendSetup(root);
  verify(plan.planId);
  const changes = plan.migrations.map(({ id, checksum }) => ({ id, checksum, status: 'recorded' }));
  return {
    ...info,
    planId: plan.planId,
    driver: plan.driver,
    modules: [],
    resources: Object.keys(plan.schema),
    warnings: plan.warnings,
    registration: null,
    ...pagination([...changes, ...(plan.id ? [{ id: plan.id, status: 'proposed' }] : [])], request),
  };
}
