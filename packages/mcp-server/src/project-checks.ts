import { discloseDiagnostic, disclosurePolicy } from '@srijika/developer-engine';
import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import {
  checkSrijikaArchitecture,
  checkSrijikaUiDiagnostics,
  inspectBackend,
  inspectBackendArchitecture,
  inspectBrowserProject,
  inspectBackendSetup,
  planModules,
  productFindings,
  visibleProductFindings,
  type BackendDiagnostic,
  type SrijikaProjectFileSystem,
} from '@srijika/developer-engine';
import { validSelection, inspectionFailure } from './backend-inspection';
import { backendScope, type BackendScope } from './backend-scope';
import type { z } from 'zod/v4';
import type { checkInput, previewInput } from './context-schemas';

export const documentation = 'https://srijika.com/docs/context/';
export type Kind = 'react' | 'browser' | 'api' | 'workspace';
type Scope = { fs: SrijikaProjectFileSystem; kind: Kind };
type Finding = {
  group: 'visual' | 'code' | 'backend' | 'browser' | 'product';
  file: string;
  id?: string;
  start?: number;
  end?: number;
  line: number;
  column: number;
  code: string;
  severity: 'error' | 'warning';
  message: string;
};

async function selectBackend(
  { fs, kind }: Scope,
  request: { app?: string | undefined; target?: BackendScope['target'] | undefined },
) {
  if (kind !== 'api' && kind !== 'workspace')
    throw new Error('Select an initialized API or a service workspace.');
  if (kind === 'workspace' && request.app !== 'api')
    throw new Error('Select the API explicitly with app set to api.');
  const selected = await backendScope(fs.root, request.target).catch((error: unknown) => {
    throw new Error(inspectionFailure(error));
  });
  if (
    selected.standalone !== (kind === 'api') ||
    (!selected.standalone && selected.prefix !== 'apps/api/')
  )
    throw new Error('API selection changed. Reconnect to the project root.');
  return selected;
}

function digest(values: unknown[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

// Compiler messages can quote arbitrary source text, import specifiers or configuration.
const reasons: Record<string, string> = {
  'backend/import': 'Import crosses an owner boundary. Use the public entry point.',
  'backend/line-limit':
    'This file exceeds the backend line limit. Extract a private part or field group.',
  'backend/bindings':
    'Check the registered file, exported symbol and operation owner for this target.',
  'backend/declaration': 'Check this resource declaration against the supported literal schema.',
  'backend/gateway': 'Check the gateway contract and its declared dependencies.',
  'backend/go-cycle': 'Remove the Go package import cycle.',
  'backend/shared-cycle': 'Break the cycle between shared owners.',
  'backend/rust-visibility': 'Check Rust module and item visibility at this reference.',
  'backend/rust-cfg': 'Check the active Rust configuration.',
  'backend/rust-edge': 'Declare the local targets for this Rust reference.',
  'backend/unresolved': 'Local reference could not be resolved. Check the path and active target.',
  'backend/ambiguous': 'Choose a single local target for this reference.',
  'backend/unsupported': 'Use a supported source type and statically traceable references.',
  'backend/relation': 'Reference a compatible primary or unique field.',
  'backend/syntax': 'Correct the syntax at this location.',
};

function checkPath(path: string) {
  if (
    path.length > 1024 ||
    !validSelection(path) ||
    /[\p{Cc}:]/u.test(path) ||
    path
      .split('/')
      .some(
        (segment) =>
          !segment ||
          segment.startsWith('.') ||
          /^(?:node_modules|target|dist|coverage|vendor|secrets?)$/iu.test(segment),
      )
  )
    throw new Error('Choose a saved source inside the API app.');
}

async function backendChecks(
  fs: SrijikaProjectFileSystem,
  backend: BackendScope,
  selected?: string,
  policyFailure = false,
) {
  const { apiRoot, target, mode, prefix } = backend;
  if (selected) {
    if (!selected.startsWith(prefix)) throw new Error('Choose a file inside the API app.');
    const path = selected.slice(prefix.length);
    checkPath(path);
    if (
      !/\.(?:[cm]?[jt]s|[jt]sx|rs|go|py)$|(?:^|\/)(?:Cargo\.toml|go\.(?:mod|work)|srijika\.(?:bindings|gateways|rules|rust|go|python)\.json)$/u.test(
        path,
      )
    )
      throw new Error('Choose an API source or analyzer manifest.');
    await fs.inspectRegularFile(selected);
  }
  const checks: Promise<{ diagnostics: BackendDiagnostic[] }>[] = [];
  if (mode !== 'architecture-only') checks.push(inspectBackend(apiRoot, target));
  if (mode === 'architecture-only' || target !== 'typescript')
    checks.push(inspectBackendArchitecture(apiRoot, target));
  const reports = await Promise.allSettled(checks);
  const blocked = reports.some((r) => r.status === 'rejected');
  const diagnostics = reports.flatMap((r) => (r.status === 'fulfilled' ? r.value.diagnostics : []));
  if (blocked && !diagnostics.length && !policyFailure)
    throw new Error(
      'Could not inspect this API. Check source paths and the selected target manifests.',
    );
  const items = new Map<string, Finding>();
  for (const d of diagnostics) {
    const file = prefix + d.file;
    if (selected && file !== selected) continue;
    checkPath(file);
    const { line, column, code, start } = d;
    let end = d.end;
    if (code === 'backend/line-limit') {
      const { source } = await fs.readText(file, 256 * 1024);
      end = start + source.slice(start, end).replace(/\r\n?$|\n$/u, '').length;
    }
    const id = digest([target, file, code, start, end]);
    items.set(id, {
      group: 'backend',
      file,
      id,
      line,
      column,
      code,
      start,
      end,
      severity: 'error',
      message: reasons[code] ?? 'Review this location with the local backend checker.',
    });
  }
  return { blocked, items: [...items.values()] };
}

function pagination<T>(items: T[], { offset, limit }: { offset: number; limit: number }) {
  if (offset > items.length) throw new Error('Offset exceeds the number of results.');
  const page: T[] = [];
  let bytes = 0;
  for (const item of items.slice(offset, offset + limit)) {
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes > 80 * 1024) break;
    page.push(item);
  }
  if (offset < items.length && !page.length) throw new Error('Result too large to return safely.');
  const next = offset + page.length;
  return {
    total: items.length,
    offset,
    nextOffset: next < items.length ? next : null,
    truncated: next < items.length,
    items: page,
  };
}

export async function scopedChecks(scope: Scope, request: z.infer<typeof checkInput>) {
  const { fs, kind } = scope;
  const { profile, file, app } = request;
  const results: Finding[] = [];
  if (kind !== 'react' && profile === 'visual')
    throw new Error('Use the code profile for backend and browser projects.');
  const backend =
    kind === 'workspace' || kind === 'api' ? await selectBackend(scope, request) : undefined;
  if (!backend && (app || request.target))
    throw new Error('Remove app and target for this project.');
  if (!backend && file) await fs.inspectRegularFile(file);
  const root = backend?.apiRoot ?? fs.root;
  const product = profile === 'visual' ? undefined : await productFindings(root);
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
  } else if (backend) {
    const report = await backendChecks(
      fs,
      backend,
      file,
      !!product && !product.policy && !product.ok,
    );
    blocked = report.blocked;
    for (const item of report.items) results.push(item);
  }
  if (product) {
    blocked ||= product.truncated || (!product.policy && !product.ok);
    const scoped = product.diagnostics.filter(
      (d) => !file || d.file === 'srijika.rules.json' || (backend?.prefix ?? '') + d.file === file,
    );
    for (const {
      file: path,
      line,
      column,
      code,
      message,
      remediation,
    } of await visibleProductFindings(root, scoped)) {
      results.push({
        group: 'product',
        file: path === '[withheld]' ? path : (backend?.prefix ?? '') + path,
        line,
        column,
        code,
        severity: 'error',
        message: message + ' ' + remediation,
      });
    }
  }
  const selection = backend ? { target: backend.target, mode: backend.mode } : {};
  const policy = await disclosurePolicy(backend?.apiRoot ?? fs.root);
  const matches = results
    .filter((row) => row.group === 'product' || !file || row.file === file)
    .map((row) => discloseDiagnostic(row, policy))
    .map((row) => ({ ...row, message: row.message.replaceAll(fs.root, '.').slice(0, 1024) }));
  const revision = digest([
    kind,
    profile,
    app,
    file,
    blocked,
    ...(backend ? [selection] : []),
    ...(product?.policy ? [product.policy, product.truncated] : []),
    matches,
  ]);
  if (request.revision && revision !== request.revision)
    throw new Error('Diagnostics changed. Repeat the first page.');
  return {
    version: 1,
    kind,
    profile,
    ...selection,
    revision,
    blocked,
    documentation,
    ...pagination(matches, request),
  };
}

export async function preview(scope: Scope, request: z.infer<typeof previewInput>) {
  const { ui, kind, expectedPlanId } = request;
  const { apiRoot: root, target, mode } = await selectBackend(scope, request);
  if (mode === 'architecture-only') throw new Error('Previews require a managed or hybrid API.');
  function verify(planId: string) {
    if (expectedPlanId && planId !== expectedPlanId)
      throw new Error('Stale plan. Request a fresh preview before review.');
  }
  const info = { version: 1, kind, target, mode, app: 'api', documentation };
  if (kind === 'module') {
    if (!request.module) throw new Error('Select a module for the preview.');
    if (ui && target !== 'typescript')
      throw new Error('Native modules do not provide dashboard pages.');
    const plan = await planModules(scope.fs.root, request.module, {
      app: 'api',
      ...(ui ? { ui } : {}),
    }).catch(() => {
      throw new Error(
        'Cannot preview this module. Check the API, providers and module prerequisites.',
      );
    });
    if (plan.target !== target) throw new Error('Module target does not match the selected API.');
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
  if (target !== 'typescript')
    throw new Error(
      'For a native setup preview, run srijika backend migrate plan . --target ' +
        target +
        ' --dry-run in the API directory.',
    );
  const plan = await inspectBackendSetup(root).catch(() => {
    throw new Error('Cannot preview setup. Check the API and migration history.');
  });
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
