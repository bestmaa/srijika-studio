import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ProjectLanguageIndex,
  type LanguageAnalysisOptions,
  type LanguageProvider,
} from '../../packages/developer-engine/src/language-analysis';
import { checkSrijikaArchitecture } from '../../packages/developer-engine/src/architecture';
import {
  extensionSupport,
  previewExtension,
  runExtension,
} from '../../packages/developer-engine/src/extension-runtime';
import {
  readLanguageSource,
  type ExtensionRequest,
  type ExtensionResponse,
} from '../../packages/developer-engine/src/extension';

const analyzerSource = String.raw`export default function inspect(request) {
  const { source, file, sourceRevision } = request.input;
  const owner = 'feature/' + file.split('/')[2];
  const symbols = [], imports = [], unsupported = [];
  let framework;
  for (const [index, text] of source.split('\n').entries()) {
    const location = (column, endColumn) => ({ file, line: index + 1, column, endLine: index + 1, endColumn });
    const [keyword, name] = text.split(' ');
    if (!name) continue;
    const column = keyword.length + 2;
    if (keyword === 'use') imports.push({ target: name, location: location(column, column + name.length) });
    if (keyword === 'fn') symbols.push({ name, kind: 'function', location: location(column, column + name.length) });
    if (keyword === 'framework') framework = name;
    if (keyword === 'dynamic') unsupported.push({ code: 'dynamic-dispatch', location: location(column, column + name.length) });
  }
  return { status: 'ok', output: {
    kind: 'language-facts', version: 1, file, sourceRevision, owner, symbols, imports, unsupported,
    ...(framework && { framework }),
  }};
}`;
const alpha = 'src/features/alpha/main.panel';
const beta = 'src/features/beta/private.panel';
let outside: string, root: string, provider: LanguageProvider, options: LanguageAnalysisOptions;

async function put(file: string, source: string) {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), source);
}

beforeEach(async () => {
  outside = await realpath(await mkdtemp(join(tmpdir(), 'language-host-')));
  root = join(outside, 'workspace');
  await mkdir(root);
  const implementation = join(outside, 'panel-analyzer.mjs');
  await writeFile(implementation, analyzerSource);
  const module = (await import(pathToFileURL(implementation).href)) as {
    default: LanguageProvider['inspect'];
  };
  provider = {
    manifest: {
      protocol: 1,
      id: 'panel-analyzer',
      version: '1.0.0',
      capabilities: ['analyze'],
      permissions: ['read'],
    },
    language: 'panel',
    suffixes: ['.panel'],
    implementationRevision: createHash('sha256').update(analyzerSource).digest('hex'),
    inspect: vi.fn((request: ExtensionRequest) => {
      readLanguageSource(request);
      return module.default(request);
    }),
  };
  options = {
    project: 'demo',
    roots: ['src/features'],
    providers: [provider],
    authorize: () => true,
    rules: [{ framework: 'panels', maxLines: 2, ownerKinds: ['shared-capability'] }],
  };
  await put('package.json', '{"name":"language-fixture","srijika":{"sourceOfTruth":"tsx"}}');
  await put('srijika.config.json', '{"sourceOfTruth":"tsx","entry":"src/App.ui.tsx"}');
  await put('src/App.ui.tsx', 'export function App(){return <div/>;}');
  await put(
    'src/features/alpha/native.logic.ts',
    'import {secret} from "../beta/hidden.logic.js";\nexport const sum = secret;',
  );
  await put('src/features/beta/hidden.logic.ts', 'export const secret = 1;');
  await put(alpha, 'framework panels\nfn render\nuse ' + beta + '\n');
  await put(beta, 'fn calculate\n');
});
afterEach(async () => {
  await rm(outside, { recursive: true, force: true });
});

it('adds externally implemented language facts and rules while retaining native diagnostics and edges', async () => {
  const report = await new ProjectLanguageIndex().analyze(root, options);
  expect(report.inspectedFiles).toBe(2);
  expect(report.files).toContainEqual({
    file: alpha,
    language: 'panel',
    owner: 'feature/alpha',
    framework: 'panels',
    status: 'checked',
  });
  expect(report.diagnostics.map(({ code }) => code)).toEqual([
    'language.line-limit',
    'language.framework-owner',
    'language.private-import',
  ]);
  expect(report.native?.diagnostics).toEqual((await checkSrijikaArchitecture(root)).diagnostics);
  expect(report.native?.diagnostics.length).toBeGreaterThan(0);
  expect(report.status).toBe('failed');
  expect(report.graph.nodes.find((node) => node.label === 'render')).toMatchObject({
    location: { file: alpha, line: 2, column: 4, start: 20, end: 26 },
  });
  expect(report.graph.edges).toContainEqual({
    from: 'file/' + alpha,
    to: 'file/' + beta,
    reason: 'Language import',
    provenance: 'reviewed',
    location: { file: alpha, line: 3, column: 5, start: 31, end: 31 + beta.length },
  });
  expect(report.graph.edges.some((edge) => edge.location.file.endsWith('native.logic.ts'))).toBe(
    true,
  );
});

it.each(['bad-location', 'wrong-owner', 'stale-facts'] as const)(
  'reports %s without adding unverified symbols',
  async (change) => {
    const original = provider.inspect;
    provider.inspect = async (request) => {
      const result = await original(request);
      const output = result.output as {
        owner: string;
        sourceRevision: string;
        symbols: { location: { line: number } }[];
      };
      if (change === 'bad-location') output.symbols[0]!.location.line = 9000;
      if (change === 'wrong-owner') output.owner = 'shared-ui/private';
      if (change === 'stale-facts') output.sourceRevision = '0'.repeat(64);
      return result;
    };
    const report = await new ProjectLanguageIndex().analyze(root, options);
    expect(
      report.files.every(
        ({ status }) => status === (change === 'stale-facts' ? 'stale' : 'invalid'),
      ),
    ).toBe(true);
    expect(report.graph.nodes.filter(({ kind }) => kind === 'uncertain')).toHaveLength(2);
    expect(report.graph.nodes.some(({ label }) => label === 'render')).toBe(false);
    expect(report.graph.edges.some(({ reason }) => reason === 'Language import')).toBe(false);
  },
);

it('limits unsupported and disallowed facts and does not forward protected source', async () => {
  await put(alpha, 'fn render\ndynamic unknown-route\n');
  await put(
    'src/features/beta/srijika.disclosure.json',
    '{"version":1,"excludePaths":["private.panel"]}',
  );
  const index = new ProjectLanguageIndex();
  const report = await index.analyze(root, options);
  expect(report.inspectedFiles).toBe(1);
  expect(report.withheld).toBe(1);
  expect(report.files[0]).toMatchObject({ status: 'unsupported', file: alpha });
  expect(report.graph.nodes).toContainEqual(expect.objectContaining({ kind: 'uncertain' }));
  expect(JSON.stringify(report)).not.toContain('private.panel');
  const denied = await index.analyze(root, { ...options, authorize: () => false });
  expect(denied).toMatchObject({ inspectedFiles: 0, reusedFiles: 0, withheld: 2 });
});

it('optionally runs the out-of-tree analyzer through the reviewed process boundary', async (test) => {
  const availability = await extensionSupport();
  if (!availability.supported) test.skip('Host lacks an isolated extension runtime.');
  const bytes = Buffer.from(analyzerSource);
  const approval = previewExtension(provider.manifest, bytes, 'trusted-js');
  provider.inspect = (request) =>
    runExtension(approval, bytes, request, { approval: approval.digest, authorize: () => true });
  const report = await new ProjectLanguageIndex().analyze(root, options);
  expect(report.inspectedFiles).toBe(2);
  expect(report.graph.nodes.find((node) => node.label === 'render')).toBeDefined();
  expect(report.diagnostics.map(({ code }) => code)).toContain('language.private-import');
}, 15000);

it('matches incremental edges and diagnostics after one edit and measures time and sampled heap', async () => {
  const count = process.env['SRIJIKA_LANGUAGE_BENCHMARK'] ? 120 : 8;
  const generated = Array.from(
    { length: count },
    (_, index) => 'src/features/alpha/piece-' + index + '.panel',
  );
  await Promise.all(
    generated.map((file, index) => put(file, 'fn part' + index + '\nuse ' + alpha)),
  );
  const index = new ProjectLanguageIndex();
  await index.analyze(root, options);
  await put(alpha, 'framework panels\nfn render\nuse ' + beta + '\nfn update\n');
  const measure = async (run: () => ReturnType<ProjectLanguageIndex['analyze']>) => {
    const before = process.memoryUsage().heapUsed,
      start = performance.now();
    let peak = before;
    const timer = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().heapUsed);
    }, 5);
    try {
      const result = await run();
      const after = process.memoryUsage().heapUsed;
      return {
        result,
        ms: performance.now() - start,
        heapDelta: after - before,
        sampledPeak: Math.max(peak, after),
      };
    } finally {
      clearInterval(timer);
    }
  };
  const incremental = await measure(() => index.analyze(root, options));
  const complete = await measure(() => index.analyze(root, { ...options, mode: 'full' }));
  expect(incremental.result.inspectedFiles).toBe(1);
  expect(incremental.result.reusedFiles).toBe(count + 1);
  expect(complete.result.inspectedFiles).toBe(count + 2);
  expect(incremental.result.graph).toEqual(complete.result.graph);
  expect(incremental.result.diagnostics).toEqual(complete.result.diagnostics);
  expect(incremental.result.native?.diagnostics).toEqual(complete.result.native?.diagnostics);
  if (process.env['SRIJIKA_LANGUAGE_BENCHMARK'])
    console.log({
      files: count + 2,
      edges: complete.result.graph.edges.length,
      diagnostics: complete.result.diagnostics.length,
      incrementalMs: incremental.ms,
      completeMs: complete.ms,
      incrementalHeapDelta: incremental.heapDelta,
      completeHeapDelta: complete.heapDelta,
      incrementalSampledPeak: incremental.sampledPeak,
      completeSampledPeak: complete.sampledPeak,
    });
}, 20000);

it('preserves provider diagnostics while failing closed on a project source edit during inspection', async () => {
  const original = provider.inspect;
  provider.inspect = async (request): Promise<ExtensionResponse> => {
    const response = await original(request);
    const input = readLanguageSource(request);
    return {
      ...response,
      diagnostics: [
        {
          code: 'NOTED',
          message: 'Reviewed analyzer diagnostic',
          severity: 'info',
          location: { file: input.file, line: 1, column: 1 },
        },
      ],
    };
  };
  const result = await new ProjectLanguageIndex().analyze(root, options);
  expect(result.diagnostics.some(({ code }) => code === 'ext-panel-analyzer.NOTED')).toBe(true);
  provider.inspect = async (request) => {
    const file = readLanguageSource(request).file;
    if (file === alpha) await put(file, 'fn changed\n');
    return original(request);
  };
  await expect(new ProjectLanguageIndex().analyze(root, options)).rejects.toThrow(/Source changed/);
});
