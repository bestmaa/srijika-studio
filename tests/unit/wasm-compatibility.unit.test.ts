import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { discoverCargoTargets } from '../../packages/developer-engine/src/cargo-targets';
import {
  compareWasmInterfaces,
  snapshotWasmInterfaces,
  type WasmInterfaceSnapshot,
} from '../../packages/developer-engine/src/wasm-compatibility';

const module = 'pkg/math.mjs';
const declaration = 'pkg/math.d.mts';
const wasm = 'pkg/math.wasm';
const baseline = 'wasm-baseline.json';
const sourceFile = 'src/lib.rs';
const id = (blob: string | Uint8Array) => createHash('sha256').update(blob).digest('hex');
const vector = (rows: readonly number[][]) => [rows.length, ...rows.flat()];
const str = (name: string) => [Buffer.byteLength(name), ...Buffer.from(name)];
const section = (kind: number, bytes: number[]) => [kind, bytes.length, ...bytes];

function binary(names: string[], parameter = 0x7f, require = 'observe') {
  const signature = [0x60, 1, parameter, 1, 0x7f];
  const imported = require ? [[...str('host'), ...str(require), 0, 0]] : [];
  const count = names.length;
  const synthetic = [
    0,
    97,
    115,
    109,
    1,
    0,
    0,
    0,
    ...section(1, vector([signature])),
    ...section(2, vector(imported)),
    ...section(3, vector(names.map(() => [0]))),
    ...section(7, vector(names.map((name, index) => [...str(name), 0, index + imported.length]))),
    ...section(10, vector(Array.from({ length: count }, () => [4, 0, 0x41, 0, 0x0b]))),
  ];
  const data = Buffer.from(synthetic);
  expect(WebAssembly.validate(data)).toBe(true);
  return data;
}

type Fixture = { names?: string[]; declarations?: string; parameter?: number; import?: string };
let temp: string, root: string;
const signature = 'export function add(value: number): number;\n';
const put = async (file: string, content: string | Uint8Array) => {
  const absolute = join(root, file);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content);
};

async function fixture({
  names = ['add'],
  declarations = signature,
  parameter,
  import: imported,
}: Fixture = {}) {
  const rs = names
    .map(
      (name) =>
        '#[wasm_bindgen]\npub fn ' +
        name +
        '(value: ' +
        (parameter === 0x7e ? 'i64' : 'i32') +
        ') -> i32 { value as i32 }\n',
    )
    .join('');
  const js = names
    .map((name) => 'export function ' + name + '(value) { return Number(value); }\n')
    .join('');
  const data = binary(names, parameter, imported);
  await Promise.all([
    put(sourceFile, rs),
    put(module, js),
    put(declaration, declarations),
    put(wasm, data),
  ]);
  const native = await discoverCargoTargets(root);
  const crate = native.crates[0]!;
  expect(native.unknown).toEqual([]);
  expect(crate.targets[0]?.exports.map((item) => item.exported)).toEqual(names);
  await put(
    'srijika.web-bindings.json',
    JSON.stringify({
      version: 1,
      bindings: [
        {
          crate: crate.id,
          target: sourceFile,
          revision: crate.revision,
          module,
          declarations: declaration,
          wasm,
          exports: names.map((name) => ({ rust: name, js: name })),
          sha256: { module: id(js), declarations: id(declarations), wasm: id(data) },
        },
      ],
    }),
  );
  return snapshotWasmInterfaces(root);
}

beforeEach(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), 'wasm-interface-')));
  root = join(temp, 'project');
  await mkdir(root);
  vi.stubEnv('XDG_STATE_HOME', temp);
  await put(
    'Cargo.toml',
    '[package]\nname = "math"\nversion = "0.1.0"\n[lib]\ncrate-type = ["cdylib"]\n',
  );
  await put('tsconfig.json', '{"compilerOptions":{"strict":true}}');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(temp, { recursive: true, force: true });
});

it('normalizes binary imports and exports and classifies supported optional additions', async () => {
  const base = await fixture();
  expect(base.unknown).toEqual([]);
  expect(base.bindings[0]).toMatchObject({
    imports: [
      {
        module: 'host',
        name: 'observe',
        signature: { kind: 'function', parameters: ['i32'], results: ['i32'] },
      },
    ],
    exports: [
      { name: 'add', signature: { kind: 'function', parameters: ['i32'], results: ['i32'] } },
    ],
    declarations: [
      { name: 'add', parameters: [{ type: 'number', optional: false }], returns: 'number' },
    ],
  });
  const optional = await fixture({
    names: ['add', 'sub'],
    declarations:
      'export function add(value: number, round?: boolean): number;\n' +
      'export function sub(value: number): number;\n',
  });
  expect(compareWasmInterfaces(base, optional)).toMatchObject({
    status: 'compatible',
    changes: expect.arrayContaining([
      { kind: 'addition', surface: 'export', module, name: 'sub', reason: 'added' },
      {
        kind: 'compatible',
        surface: 'declaration',
        module,
        name: 'add',
        reason: 'signature-changed',
      },
    ]) as unknown,
  });
  expect((await snapshotWasmInterfaces(root)).revision).toBe(optional.revision);
});

it('detects removed exports, binary import changes and changed TypeScript/native parameter types', async () => {
  const base = await fixture({
    names: ['add', 'sub'],
    declarations: signature + 'export function sub(n: number): number;\n',
  });
  const current = await fixture({
    parameter: 0x7e,
    import: 'next',
    declarations: 'export function add(value: bigint): number;\n',
  });
  expect(compareWasmInterfaces(base, current)).toMatchObject({
    status: 'breaking',
    changes: expect.arrayContaining([
      { kind: 'break', surface: 'declaration', module, name: 'add', reason: 'signature-changed' },
      { kind: 'break', surface: 'export', module, name: 'add', reason: 'signature-changed' },
      { kind: 'break', surface: 'export', module, name: 'sub', reason: 'removed' },
      { kind: 'break', surface: 'import', module, name: '["host","next"]', reason: 'added' },
    ]) as unknown,
  });
});

it('leaves unsupported signatures and wrong-revision outputs unknown', async () => {
  const good = await fixture();
  const complex = await fixture({ declarations: 'export function add<T>(value: T): T;\n' });
  expect(compareWasmInterfaces(good, complex)).toMatchObject({
    status: 'unknown',
    unknown: expect.arrayContaining([
      { file: declaration, reason: 'unsupported-declaration' },
    ]) as unknown,
  });
  await fixture();
  await put(sourceFile, '#[wasm_bindgen]\npub fn add(value: i32) -> i32 { value + 4 }\n');
  const stale = await snapshotWasmInterfaces(root);
  expect(compareWasmInterfaces(good, stale)).toMatchObject({
    status: 'unknown',
    unknown: expect.arrayContaining([
      { file: 'srijika.web-bindings.json', reason: 'stale-crate' },
    ]) as unknown,
  });
  await fixture();
  await put(wasm, binary(['other']));
  expect(compareWasmInterfaces(good, await snapshotWasmInterfaces(root)).status).toBe('unknown');
});

it('generates after an explicit review and typechecks a real consumer against the generated module', async () => {
  const base = await fixture();
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  const cli = (...args: string[]) =>
    runSrijikaCli(['wasm', args[0]!, root, ...args.slice(1), '--json']);
  expect(await cli('snapshot')).toBe(0);
  expect(JSON.parse(String(output.mock.lastCall?.[0]))).toEqual(base);
  await put(baseline, JSON.stringify(base));
  expect(await cli('check', '--baseline', baseline)).toBe(0);
  const handwritten = await readFile(join(root, declaration), 'utf8');
  expect(await cli('client', '--module', module)).toBe(0);
  const plan = JSON.parse(String(output.mock.lastCall?.[0])) as {
    planId: string;
    directory: string;
  };
  expect(
    await readFile(join(root, plan.directory, 'client.mjs'), 'utf8').catch(() => null),
  ).toBeNull();
  await expect(cli('client', '--module', module, '--apply', 'wrong')).rejects.toThrow(
    /plan changed/,
  );
  expect(await cli('client', '--module', module, '--apply', plan.planId)).toBe(0);
  await put(
    'consumer.mts',
    [
      'import { add } from "./' + plan.directory + '/client.mjs";',
      'export const total: number = add(7);',
      '// @ts-expect-error The published declaration requires a number.',
      'add("wrong");',
    ].join('\n'),
  );
  const program = ts.createProgram([join(root, 'consumer.mts')], {
    strict: true,
    noEmit: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
  });
  expect(ts.getPreEmitDiagnostics(program)).toEqual([]);
  expect(await cli('client', '--module', module, '--apply', plan.planId)).toBe(0);
  expect((JSON.parse(String(output.mock.lastCall?.[0])) as { status: string }).status).toBe(
    'already-generated',
  );
  const edited = 'export const preserve = 1;\n';
  await writeFile(join(root, plan.directory, 'client.d.mts'), edited);
  await expect(cli('client', '--module', module, '--apply', plan.planId)).rejects.toThrow(
    /identity changed/,
  );
  expect(await readFile(join(root, plan.directory, 'client.d.mts'), 'utf8')).toBe(edited);
  expect(await readFile(join(root, declaration), 'utf8')).toBe(handwritten);
}, 15000);

it('measures comparison accuracy and time across paired native and web interface cases', async () => {
  const base = await fixture();
  const answers = [
    [base, 'compatible'],
    [
      await fixture({ declarations: 'export function add(n: number, flag?: boolean): number;' }),
      'compatible',
    ],
    [await fixture({ declarations: 'export function add(n: string): number;' }), 'breaking'],
    [
      await fixture({ names: ['sub'], declarations: 'export function sub(n: number): number;' }),
      'breaking',
    ],
    [await fixture({ parameter: 0x7e }), 'breaking'],
    [await fixture({ declarations: 'export function add<T>(value: T): T;' }), 'unknown'],
  ] satisfies [WasmInterfaceSnapshot, string][];
  // Warm each pair once before measuring runtime.
  const observed = answers.map(([value]) => compareWasmInterfaces(base, value).status);
  expect(observed).toEqual(answers.map(([, expected]) => expected));
  if (process.env['SRIJIKA_WASM_BENCHMARK']) {
    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      for (const [value] of answers) compareWasmInterfaces(base, value);
    }
    const elapsed = performance.now() - start;
    const comparisons = 100 * answers.length;
    console.log({
      pairs: answers.length,
      correct: observed.length,
      comparisons,
      elapsed,
      meanMicroseconds: (elapsed * 1000) / comparisons,
    });
  }
});
