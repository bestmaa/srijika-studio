import { expect, it, vi } from 'vitest';
import {
  createExtensionRequest,
  defineExtension,
  defaultExtensionLimits,
  discoverExtensions,
  encodeExtensionRequest,
  extensionLimits,
  parseExtensionManifest,
  parseExtensionRequest,
  parseExtensionResult,
  respondToExtension,
  validateExtensionResult,
  type ExtensionManifest,
} from '../../packages/developer-engine/src/extension';
import { checkExtension } from '../../packages/developer-engine/src/extension-test';

const manifest: ExtensionManifest = {
  protocol: 1,
  id: 'sample',
  version: '1.0.0',
  capabilities: ['inspect'],
};
const project = { id: 'shop', revision: 'f'.repeat(64) };
const probe = { capability: 'inspect', project, id: 'review-1' } as const;
const request = createExtensionRequest(manifest, probe);
const reply = {
  protocol: 1,
  id: probe.id,
  extension: manifest.id,
  revision: project.revision,
  status: 'ok',
} as const;
const location = { file: 'src/View.ts', line: 3, column: 1, endLine: 3, endColumn: 10 };
const diagnostic = { code: 'owner', severity: 'warning', message: 'Check ownership.', location };
const node = { id: 'sample:View', kind: 'component', label: 'View', location };
const edge = { from: node.id, to: 'file/src/View.ts', reason: 'Uses file', location };

it('negotiates only declared capabilities without invoking the extension', () => {
  const handle = vi.fn(() => ({ status: 'ok' as const }));
  const provider = defineExtension(manifest, handle);
  expect(discoverExtensions([])).toEqual([]);
  const older = {
    ...manifest,
    id: 'other',
    version: '0.1.0',
    capabilities: ['build'],
    permissions: ['process'],
  };
  expect(discoverExtensions([provider.manifest, older], 'build')).toEqual([older]);
  expect(discoverExtensions([provider.manifest, older], 'context')).toEqual([]);
  expect(handle).not.toHaveBeenCalled();
  expect(() => discoverExtensions([manifest, manifest])).toThrow(/Duplicate/);
  expect(() => createExtensionRequest(manifest, { ...probe, capability: 'test' })).toThrow(
    /Undeclared/,
  );
  for (const patch of [
    { id: '../sample' },
    { version: 'latest' },
    { protocol: 2 },
    { entry: 'file.mjs' },
    { capabilities: [] },
    { capabilities: ['inspect', 'inspect'] },
    { permissions: ['all'] },
  ])
    expect(() => parseExtensionManifest({ ...manifest, ...patch })).toThrow();
});

it('accepts older v1 frames without optional fields, defaults limits and preserves correlation', async () => {
  const text = JSON.stringify({ ...probe, extension: 'sample', protocol: 1 });
  expect(parseExtensionRequest(text + '\r\n')).toEqual({
    ...request,
    limits: defaultExtensionLimits,
  });
  expect(parseExtensionResult(JSON.stringify(reply), request)).toEqual(reply);
  expect(parseExtensionRequest(encodeExtensionRequest(request))).toEqual(request);
  const handler = defineExtension(manifest, ({ project: mutable }) => {
    mutable.revision = 'changed';
    return {
      status: 'ok',
      diagnostics: [{ ...diagnostic, severity: 'warning' }],
      graph: { nodes: [node], edges: [edge] },
      output: { count: 1 },
    };
  });
  expect(parseExtensionResult(await respondToExtension(handler, text), request)).toMatchObject({
    ...reply,
    diagnostics: [diagnostic],
    graph: { nodes: [node], edges: [edge] },
    output: { count: 1 },
  });
  const failure = defineExtension(manifest, () => {
    throw new Error('Private failure');
  });
  const error = await respondToExtension(failure, text);
  expect(error).not.toContain('Private');
  expect(parseExtensionResult(error, request).status).toBe('failed');
  const other = createExtensionRequest(
    { ...manifest, capabilities: ['test'] },
    { ...probe, capability: 'test' },
  );
  expect(
    parseExtensionResult(await respondToExtension(failure, encodeExtensionRequest(other)), other)
      .status,
  ).toBe('unsupported');
});

it('rejects malformed frames, foreign operations, stale revisions and incorrect graph changes', () => {
  for (const patch of [
    { protocol: 2 },
    { id: 'different' },
    { extension: 'other' },
    { revision: 'b'.repeat(64) },
    { status: 'passed' },
    { status: 'failed', output: true },
    { write: 'file' },
    { diagnostics: [{ ...diagnostic, severity: 'unknown' }] },
    { graph: { nodes: [node, node], edges: [] } },
    { graph: { nodes: [], edges: [{ ...edge, to: '' }] } },
  ])
    expect(() => validateExtensionResult({ ...reply, ...patch }, request)).toThrow();
  for (const patch of [
    { file: '../private' },
    { file: '/etc/private' },
    { file: 'C:\\folder' },
    { line: 0 },
    { column: 0 },
    { endLine: 2 },
    { endColumn: 0 },
  ]) {
    const invalid = { ...location, ...patch };
    expect(() =>
      validateExtensionResult(
        { ...reply, diagnostics: [{ ...diagnostic, location: invalid }] },
        request,
      ),
    ).toThrow();
    expect(() =>
      validateExtensionResult(
        { ...reply, graph: { nodes: [{ ...node, location: invalid }], edges: [] } },
        request,
      ),
    ).toThrow();
  }
  const text = JSON.stringify(reply);
  for (const frame of ['invalid', text + '\n' + text, text + '\n\n', 'log\n' + text])
    expect(() => parseExtensionResult(frame, request)).toThrow();
  for (const patch of [
    { protocol: 2 },
    { project: { ...project, root: '/private' } },
    { project: { ...project, revision: 'old' } },
  ])
    expect(() => parseExtensionRequest(JSON.stringify({ ...request, ...patch }))).toThrow();
});

it('bounds UTF-8 bytes, structure and memory without running custom serialization', () => {
  for (const limit of [
    { timeoutMs: 0 },
    { resultBytes: 255 },
    { memoryBytes: 2 },
    { timeoutMs: 60001 },
  ])
    expect(() => extensionLimits(limit)).toThrow();
  const small = createExtensionRequest(manifest, { ...probe, limits: { resultBytes: 256 } });
  expect(small.limits.memoryBytes).toEqual(defaultExtensionLimits.memoryBytes);
  const output = 'ñ'.repeat(65);
  const wire = JSON.stringify({ ...reply, output });
  expect(wire.length).toBeLessThan(256);
  expect(() => parseExtensionResult(wire, small)).toThrow();
  const getter = vi.fn(() => 1);
  const object = Object.defineProperty({}, 'toJSON', { get: getter });
  const cycle: unknown[] = [];
  cycle.push(cycle);
  for (const input of [object, cycle, Infinity, Array(100), { payload: 'x'.repeat(1048577) }])
    expect(() => createExtensionRequest(manifest, { ...probe, input })).toThrow();
  expect(getter).not.toHaveBeenCalled();
});

it('tests every advertised operation and reports failures, missing checks, timeouts and unsupported results', async () => {
  const provider = defineExtension(manifest, () => ({ status: 'ok' }));
  const exchange = (line: string) => respondToExtension(provider, line);
  expect((await checkExtension(manifest, exchange, [probe])).ok).toBe(true);
  const declared: ExtensionManifest = { ...manifest, capabilities: ['inspect', 'test'] };
  expect(await checkExtension(declared, exchange, [probe])).toMatchObject({
    ok: false,
    checks: [{ status: 'missing' }, { status: 'passed' }],
  });
  expect(
    (await checkExtension(declared, exchange, [probe, { ...probe, capability: 'test', id: 'two' }]))
      .checks[1]?.status,
  ).toBe('unsupported');
  expect((await checkExtension(manifest, () => '{bad}', [probe])).ok).toBe(false);
  expect((await checkExtension(manifest, exchange, [{ ...probe, verify: () => false }])).ok).toBe(
    false,
  );
  const aborted = vi.fn();
  const timed = await checkExtension(
    manifest,
    (_line, signal) => new Promise(() => signal.addEventListener('abort', aborted)),
    [{ ...probe, limits: { timeoutMs: 5 } }],
  );
  expect(timed.checks[0]?.status).toBe('timeout');
  expect(aborted).toHaveBeenCalledOnce();
});
