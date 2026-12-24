import { projectIdentity } from './artifact-store.js';
import { createHash } from 'node:crypto';
import { digest } from './backend/impact.js';
import { disclosurePolicy } from './disclosure.js';
import {
  SrijikaProjectFileSystem as FS,
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES as ignored,
} from './project-filesystem.js';
import { buildInputs } from './workspace-build-plan.js';
import { parseExtensionManifest, createExtensionRequest } from './extension.js';
import { previewExtension, runExtension, type ExtensionMode } from './extension-runtime.js';
import {
  readProviderInput,
  readProviderOutput,
  type ProviderOutput,
  type ProviderKind,
} from './extension-providers.js';
const config = 'srijika.providers.json';
const supported = ['context', 'build', 'test'];
const slug = /^[a-z][a-z0-9_-]{0,63}$/;
interface Row {
  manifest: unknown;
  mode: ExtensionMode;
  module: string;
  sources: string[];
}
function invalid(): never {
  throw new Error('Check the optional provider manifest, disclosure rules and source limits.');
}

async function approvedFile(fs: FS, path: string, limit: number, excerpt = false) {
  if (
    typeof path !== 'string' ||
    path.length > 256 ||
    !path.split('/').every((part) => /^[\w+-][\w.+-]*$/.test(part) && !ignored.has(part))
  )
    invalid();
  const parts = path.split('/');
  if (parts.length > 24 || (await fs.inspectRegularFile(path)).nlink !== 1) invalid();
  const input = await fs.readBytes(path, limit);
  const lines = excerpt
    ? new TextDecoder('utf-8', { fatal: true }).decode(input.data).split(/\r?\n/u)
    : [];
  for (let index = 0; index < parts.length; index++) {
    const folder = parts.slice(0, index).join('/');
    if (index && !(await fs.isRegularFile(folder + '/srijika.disclosure.json'))) continue;
    const policy = await disclosurePolicy(fs.resolve(folder));
    const file = parts.slice(index).join('/');
    if (!policy.allowsPath(file) || lines.some((line) => !policy.allowsExcerpt(file, line)))
      invalid();
  }
  return input.data;
}
async function registry(root: string) {
  const fs = await FS.open(root);
  if (!(await fs.isRegularFile(config))) return { fs, project: '', rows: [] };
  const data = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(await approvedFile(fs, config, 65536)),
  ) as { version: number; project: string; providers: Row[] };
  const policy = await disclosurePolicy(fs.root);
  if (
    data.version !== 1 ||
    typeof data.project !== 'string' ||
    !slug.test(data.project) ||
    !policy.allowsText(data.project) ||
    !Array.isArray(data.providers) ||
    data.providers.length > 8
  )
    invalid();
  const ids = new Set<string>();
  const rows = [];
  for (const row of data.providers) {
    const manifest = parseExtensionManifest(row.manifest);
    if (
      ids.has(manifest.id) ||
      manifest.id === 'srijika' ||
      !policy.allowsText(manifest.id) ||
      !policy.allowsText(manifest.version)
    )
      invalid();
    ids.add(manifest.id);
    if (
      !Array.isArray(row.sources) ||
      row.sources.length > 8 ||
      new Set(row.sources).size !== row.sources.length ||
      row.sources.some((s) => typeof s !== 'string') ||
      manifest.permissions?.some((p) => p !== 'read') ||
      (row.sources.length && !manifest.permissions?.includes('read'))
    )
      invalid();
    const code = await approvedFile(fs, row.module, 1024 * 1024);
    const preview = previewExtension(manifest, code, row.mode);
    const names = manifest.capabilities
      .filter((c) => supported.includes(c))
      .map((c) => manifest.id + '.' + c);
    if (!names.length) invalid();
    rows.push({ preview, names, code, sources: row.sources, module: row.module });
  }
  return { fs, project: data.project, rows };
}
export async function listProjectProviders(root: string) {
  const { rows } = await registry(root);
  return rows.map(({ preview, names }) => ({
    id: preview.manifest.id,
    version: preview.manifest.version,
    mode: preview.mode,
    names,
    digest: preview.digest,
  }));
}
export interface ProviderSelection {
  name: string;
  subject: string;
}
export interface ProviderGrant {
  approval: string;
  readOnly?: boolean;
  signal?: AbortSignal;
  permitted?: () => boolean | Promise<boolean>;
}
async function prepare(root: string, selection: ProviderSelection) {
  const { name, subject } = selection;
  const { fs, project, rows } = await registry(root);
  const row = rows.find((r) => r.names.includes(name));
  if (
    !row ||
    typeof subject !== 'string' ||
    !slug.test(subject) ||
    !(await disclosurePolicy(fs.root)).allowsText(subject)
  )
    invalid();
  const revision = (await buildInputs(fs)).revision;
  const kind = name.split('.')[1] as ProviderKind;
  const sources = [];
  for (const file of row.sources) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      await approvedFile(fs, file, 16384, true),
    );
    sources.push({ file, text });
  }
  const request = createExtensionRequest(row.preview.manifest, {
    id: 'provider',
    capability: kind,
    project: { id: project, revision },
    limits: { memoryBytes: 2 * 1024 ** 3, timeoutMs: 10000, resultBytes: 32768 },
    input: { version: 1, subject, sources },
  });
  readProviderInput(request);
  const plan = {
    name,
    subject,
    kind,
    module: row.module,
    project,
    revision,
    mode: row.preview.mode,
    digest: row.preview.digest,
    sources: sources.map((s) => ({
      file: s.file,
      bytes: Buffer.byteLength(s.text),
      sha256: digest(s.text),
    })),
    limits: request.limits,
    optional: true as const,
  };
  const planId = digest(JSON.stringify([await projectIdentity(fs), plan]));
  return { row, request, plan: { ...plan, planId } };
}
export async function previewProjectProvider(root: string, selection: ProviderSelection) {
  return (await prepare(root, selection)).plan;
}

function summary(output: ProviderOutput) {
  if (output.kind !== 'build') return output;
  return {
    kind: output.kind,
    outputs: output.outputs.map(({ name, text }) => ({
      name,
      bytes: Buffer.byteLength(text),
      digest: createHash('sha256').update(text).digest('hex'),
    })),
  };
}
export function projectProviders(root: string, permission?: () => boolean | Promise<boolean>) {
  async function available() {
    if (permission && !(await permission())) throw new Error('Provider access denied.');
  }
  async function secure<T>(load: () => Promise<T>) {
    await available();
    const result = await load();
    await available();
    return result;
  }
  const builds = new Map<string, ProviderOutput>();
  async function run(selection: ProviderSelection, grant: ProviderGrant) {
    const selected = { ...selection };
    const { approval, signal, readOnly, permitted } = grant;
    signal?.throwIfAborted();
    if (permitted && !(await permitted())) throw new Error('Provider access denied.');
    const { row, request, plan } = await secure(() => prepare(root, selected));
    async function authorize() {
      signal?.throwIfAborted();
      if (
        approval !== plan.planId ||
        (readOnly && plan.kind !== 'context') ||
        (permitted && !(await permitted()))
      )
        return false;
      const next = await secure(() => previewProjectProvider(root, selected));
      signal?.throwIfAborted();
      return next.planId === plan.planId && (!permitted || (await permitted()));
    }
    if (!(await authorize())) throw new Error('Provider approval unavailable or out of date.');
    const cached = builds.get(plan.planId);
    let output = cached;
    if (!output) {
      const response = await runExtension(row.preview, row.code, request, {
        approval: row.preview.digest,
        authorize,
        ...(signal && { signal }),
      });
      if (response.status !== 'ok') throw new Error('Optional provider did not complete.');
      output = readProviderOutput(request, response);
    }
    if (!(await authorize())) throw new Error('Provider inputs changed or access was revoked.');
    if (output.kind === 'build') {
      const rule = await disclosurePolicy(root);
      if (output.outputs.some((o) => !rule.allowsText(o.name))) invalid();
    }
    await available();
    signal?.throwIfAborted();
    if (permitted && !(await permitted())) throw new Error('Provider access denied.');
    if (output.kind === 'build' && !cached) {
      if (builds.size >= 16) builds.delete(builds.keys().next().value!);
      builds.set(plan.planId, structuredClone(output));
    }
    const passed =
      output.kind !== 'test' || (output.failed === 0 && output.passed > 0 && output.skipped === 0);
    return {
      name: plan.name,
      planId: plan.planId,
      revision: plan.revision,
      output: summary(output),
      optional: true as const,
      mandatoryChecks: 'unchanged' as const,
      reused: !!cached,
      passed,
    };
  }
  return {
    run,
    list: () => secure(() => listProjectProviders(root)),
    preview: (input: ProviderSelection) => secure(() => previewProjectProvider(root, input)),
    clear: () => builds.clear(),
  };
}
