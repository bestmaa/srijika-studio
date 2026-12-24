import {
  checkedJson,
  checkDiagnostic,
  checkGraph,
  checkKeys,
  decodeLine,
  identifier,
  object,
  revision,
  slug,
  version,
} from './extension-validation.js';

export const extensionProtocol = 1 as const;
export type ExtensionCapability = 'analyze' | 'context' | 'build' | 'test' | 'inspect';
export type ExtensionPermission = 'read' | 'write' | 'process' | 'network';
export interface ExtensionManifest {
  protocol: 1;
  id: string;
  version: string;
  capabilities: readonly ExtensionCapability[];
  permissions?: readonly ExtensionPermission[];
}
export interface ExtensionProject {
  id: string;
  revision: string;
}
export interface ExtensionLimits {
  timeoutMs: number;
  memoryBytes: number;
  resultBytes: number;
}
export const defaultExtensionLimits: Readonly<ExtensionLimits> = Object.freeze({
  timeoutMs: 5000,
  memoryBytes: 512 * 1024 * 1024,
  resultBytes: 65536,
});
export interface ExtensionRequest {
  protocol: 1;
  id: string;
  extension: string;
  capability: ExtensionCapability;
  project: ExtensionProject;
  limits: ExtensionLimits;
  input?: unknown;
}
export type ExtensionRequestOptions = Omit<
  ExtensionRequest,
  'protocol' | 'extension' | 'limits'
> & { limits?: Partial<ExtensionLimits> };
export interface ExtensionLocation {
  file: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
}
export interface ExtensionDiagnostic {
  code: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
  location?: ExtensionLocation;
}
export interface ExtensionGraphNode {
  id: string;
  kind: string;
  label: string;
  location: ExtensionLocation;
}
export interface ExtensionGraphEdge {
  from: string;
  to: string;
  reason: string;
  location: ExtensionLocation;
}
export interface ExtensionGraph {
  nodes: readonly ExtensionGraphNode[];
  edges: readonly ExtensionGraphEdge[];
}
export interface ExtensionResponse {
  status: 'ok' | 'unsupported' | 'failed';
  diagnostics?: readonly ExtensionDiagnostic[];
  graph?: ExtensionGraph;
  output?: unknown;
}
export interface ExtensionResult extends ExtensionResponse {
  protocol: 1;
  id: string;
  extension: string;
  revision: string;
}
export type ExtensionHandler = (
  request: ExtensionRequest,
) => ExtensionResponse | Promise<ExtensionResponse>;
export interface Extension {
  manifest: ExtensionManifest;
  handle: ExtensionHandler;
}

const capabilities = ['analyze', 'context', 'build', 'test', 'inspect'];
const permissions = ['read', 'write', 'process', 'network'];
const requestLimit = 1024 * 1024;
function allowed(values: unknown, choices: string[]) {
  return (
    Array.isArray(values) &&
    values.length <= choices.length &&
    new Set(values).size === values.length &&
    values.every((value: unknown) => typeof value === 'string' && choices.includes(value))
  );
}
export function parseExtensionManifest(value: unknown): ExtensionManifest {
  const row = object(checkedJson(value, 4096));
  checkKeys(row, ['protocol', 'id', 'version', 'capabilities', 'permissions']);
  if (
    row['protocol'] !== extensionProtocol ||
    !slug(row['id']) ||
    !version(row['version']) ||
    !allowed(row['capabilities'], capabilities) ||
    !(row['capabilities'] as unknown[]).length ||
    (row['permissions'] !== undefined && !allowed(row['permissions'], permissions))
  )
    throw new Error('Unsupported extension manifest. Use protocol 1.');
  return row as unknown as ExtensionManifest;
}

/** Pure discovery over host-supplied declarations. No resolution, installation or activation. */
export function discoverExtensions(
  manifests: readonly unknown[],
  wanted?: ExtensionCapability,
): ExtensionManifest[] {
  if (manifests.length > 64 || (wanted !== undefined && !capabilities.includes(wanted)))
    throw new Error('Invalid extension discovery request.');
  const ids = new Set<string>();
  return manifests.map(parseExtensionManifest).filter((manifest) => {
    if (ids.has(manifest.id)) throw new Error('Duplicate extension ID.');
    ids.add(manifest.id);
    return wanted === undefined || manifest.capabilities.includes(wanted);
  });
}

export function extensionLimits(partial: Partial<ExtensionLimits> = {}): ExtensionLimits {
  const row = object(checkedJson(partial, 512));
  checkKeys(row, ['timeoutMs', 'memoryBytes', 'resultBytes']);
  const limits = { ...defaultExtensionLimits, ...row };
  function between(value: number, min: number, max: number) {
    return Number.isSafeInteger(value) && value >= min && value <= max;
  }
  if (
    !between(limits.timeoutMs, 1, 60000) ||
    !between(limits.memoryBytes, 16 * 1024 * 1024, 4 * 1024 ** 3) ||
    !between(limits.resultBytes, 256, requestLimit)
  )
    throw new Error('Extension limits out of range.');
  return limits;
}

function requestFrom(value: unknown): ExtensionRequest {
  const row = object(checkedJson(value, requestLimit));
  checkKeys(row, ['protocol', 'id', 'extension', 'capability', 'project', 'limits', 'input']);
  const project = object(row['project']);
  checkKeys(project, ['id', 'revision']);
  if (
    row['protocol'] !== extensionProtocol ||
    !identifier(row['id']) ||
    !slug(row['extension']) ||
    typeof row['capability'] !== 'string' ||
    !capabilities.includes(row['capability']) ||
    !slug(project['id']) ||
    !revision(project['revision'])
  )
    throw new Error('Invalid extension request.');
  const request = row as unknown as ExtensionRequest;
  request.limits = extensionLimits(request.limits);
  const minimal = {
    protocol: 1,
    id: request.id,
    extension: request.extension,
    revision: request.project.revision,
    status: 'unsupported',
  };
  if (Buffer.byteLength(JSON.stringify(minimal)) + 1 > request.limits.resultBytes)
    throw new Error('Result limit cannot carry the response envelope.');
  return request;
}
export function createExtensionRequest(
  manifest: ExtensionManifest,
  options: ExtensionRequestOptions,
): ExtensionRequest {
  const provider = parseExtensionManifest(manifest);
  const fields = object(checkedJson(options, requestLimit));
  checkKeys(fields, ['id', 'project', 'capability', 'input', 'limits']);
  const request = requestFrom({ ...fields, protocol: extensionProtocol, extension: provider.id });
  if (!provider.capabilities.includes(request.capability))
    throw new Error('Undeclared extension capability.');
  return request;
}
export function encodeExtensionRequest(request: ExtensionRequest): string {
  const line = JSON.stringify(requestFrom(request)) + '\n';
  if (Buffer.byteLength(line) > requestLimit) throw new Error('Extension request too large.');
  return line;
}
export function parseExtensionRequest(text: string): ExtensionRequest {
  return requestFrom(decodeLine(text, requestLimit));
}

export function validateExtensionResult(
  value: unknown,
  request: ExtensionRequest,
): ExtensionResult {
  const expected = requestFrom(request);
  const row = object(checkedJson(value, expected.limits.resultBytes));
  checkKeys(row, [
    'protocol',
    'id',
    'extension',
    'revision',
    'status',
    'diagnostics',
    'graph',
    'output',
  ]);
  if (
    row['protocol'] !== extensionProtocol ||
    row['id'] !== expected.id ||
    row['extension'] !== expected.extension ||
    row['revision'] !== expected.project.revision ||
    !['ok', 'unsupported', 'failed'].some((status) => status === row['status']) ||
    (row['status'] !== 'ok' && (row['output'] !== undefined || row['graph'] !== undefined))
  )
    throw new Error('Invalid, stale or mismatched extension result.');
  const diagnostics = row['diagnostics'];
  if (diagnostics !== undefined) {
    if (!Array.isArray(diagnostics) || diagnostics.length > 256)
      throw new Error('Invalid extension diagnostics.');
    diagnostics.forEach(checkDiagnostic);
  }
  if (row['graph'] !== undefined) checkGraph(row['graph']);
  return row as unknown as ExtensionResult;
}
export function parseExtensionResult(text: string, request: ExtensionRequest): ExtensionResult {
  return validateExtensionResult(
    decodeLine(text, extensionLimits(request.limits).resultBytes),
    request,
  );
}

export function defineExtension(manifest: ExtensionManifest, handle: ExtensionHandler): Extension {
  if (typeof handle !== 'function') throw new Error('Missing extension handler.');
  return { manifest: parseExtensionManifest(manifest), handle };
}

/** Provider-side helper. Only call for a provider the host has explicitly started. */
export async function respondToExtension(provider: Extension, text: string): Promise<string> {
  const request = parseExtensionRequest(text);
  const manifest = parseExtensionManifest(provider.manifest);
  if (request.extension !== manifest.id) throw new Error('Extension ID mismatch.');
  let response: ExtensionResponse = { status: 'unsupported' };
  if (manifest.capabilities.includes(request.capability)) {
    try {
      response = await provider.handle(structuredClone(request));
    } catch {
      response = { status: 'failed' };
    }
  }
  const body = object(checkedJson(response, request.limits.resultBytes));
  checkKeys(body, ['status', 'diagnostics', 'graph', 'output']);
  const result = validateExtensionResult(
    {
      ...body,
      protocol: extensionProtocol,
      id: request.id,
      extension: request.extension,
      revision: request.project.revision,
    },
    request,
  );
  return JSON.stringify(result) + '\n';
}

/** Serve one bounded UTF-8 request on stdin followed by EOF. Reserve stdout for the response. */
export async function serveExtension(provider: Extension): Promise<void> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    if (!Buffer.isBuffer(chunk) || (size += chunk.length) > requestLimit)
      throw new Error('Invalid extension request stream.');
    parts.push(chunk);
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts));
  process.stdout.write(await respondToExtension(provider, text));
}

export {
  languageAnalysisVersion,
  readLanguageSource,
  type LanguageFacts,
  type LanguageImport,
  type LanguageSource,
  type LanguageSymbol,
} from './language-contract.js';
