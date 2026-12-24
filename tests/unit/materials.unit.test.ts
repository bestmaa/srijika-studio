import { runSrijikaCli } from '../../packages/cli/src/cli';
import { mkdir, mkdtemp, realpath, readFile, writeFile, rm, link, readdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import {
  validateMaterials,
  verifiedAssetCopy,
  type ShaderValidator,
  type MaterialSettings,
} from '../../packages/developer-engine/src/materials';

let root: string;
const metadata = 'srijika.materials.json';
const asset = 'assets/base.rgba',
  shader = 'assets/color.wgsl';
const body = '@fragment fn shade() -> @location(0) vec4f {\n  return vec4f(1.0);\n}';
const pixels = Buffer.alloc(64 * 64 * 4, 255);
const scene = {
  version: 1,
  id: 'panel',
  entities: [],
  assets: [
    { kind: 'texture', id: 'base', file: asset },
    { kind: 'texture', id: 'reuse', file: asset },
    { kind: 'shader', id: 'color', file: shader },
    {
      kind: 'material',
      id: 'panel',
      refs: [
        { kind: 'texture', id: 'base' },
        { kind: 'shader', id: 'color' },
      ],
    },
  ],
};
const settings: MaterialSettings = {
  version: 1,
  scene: 'panel',
  shaders: [
    {
      id: 'color',
      language: 'wgsl',
      variants: [
        {
          id: 'flat',
          inputs: [
            { name: 'tint', type: 'vec4' },
            { name: 'map', type: 'texture2d' },
            { name: 'alpha', type: 'float', optional: true },
          ],
          extensions: [{ id: 'detail', required: false }],
        },
        { id: 'grayscale', inputs: [{ name: 'tint', type: 'float' }] },
      ],
    },
  ],
  materials: [
    {
      id: 'panel',
      shader: 'color',
      variant: 'flat',
      inputs: [
        { name: 'tint', type: 'vec4' },
        { name: 'map', type: 'texture2d', texture: 'base' },
      ],
    },
  ],
  textures: ['base', 'reuse'].map((id) => ({ id, format: 'rgba8', width: 64, height: 64 })),
};
const validator: ShaderValidator = {
  language: 'wgsl',
  version: 'v1',
  validate: ({ source }) =>
    Promise.resolve({ valid: source.includes('@fragment fn shade('), line: 1 }),
};
async function save(value: unknown) {
  await writeFile(join(root, metadata), JSON.stringify(value, null, 2));
}
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'materials-')));
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'srijika.scene.json'), JSON.stringify(scene, null, 2));
  await save(settings);
  await writeFile(join(root, asset), pixels);
  await writeFile(join(root, shader), body);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

it('previews through the CLI without a language validator or implicit file changes', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  expect(await runSrijikaCli(['scene', 'material-schema', '--json'])).toBe(0);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({ type: 'object' });
  const command = ['scene', 'materials', '--project', root, '--json'];
  expect(await runSrijikaCli(command)).toBe(1);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
    complete: false,
    suggestions: [],
  });
  expect(await runSrijikaCli([...command, '--suggestions'])).toBe(1);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
    suggestions: [{ method: 'gzip' }, { method: 'opaque-rgb8' }],
  });
  expect(await readFile(join(root, asset))).toEqual(pixels);
  await expect(runSrijikaCli([...command, '--validator', 'path'])).rejects.toThrow();
});

it('checks selected material variants, reports unavailable validation and handles optional extensions', async () => {
  const plain = await validateMaterials(root);
  expect(plain).toMatchObject({
    complete: false,
    passed: false,
    checked: 0,
    assets: 2,
    bytes: pixels.length + Buffer.byteLength(body),
    suggestions: [],
  });
  expect(plain.diagnostics.map((d) => d.code)).toEqual([
    'extension-unavailable',
    'validator-unavailable',
  ]);
  const report = await validateMaterials(root, { validator });
  expect(report).toMatchObject({
    complete: true,
    passed: true,
    checked: 1,
    diagnostics: [{ severity: 'info', input: 'detail' }],
  });
  const gray = structuredClone(settings);
  gray.materials[0]!.variant = 'grayscale';
  gray.materials[0]!.inputs = [{ name: 'tint', type: 'float' }];
  await save(gray);
  expect((await validateMaterials(root, { validator })).diagnostics).toEqual([]);
  const required = structuredClone(settings);
  required.shaders[0]!.variants[0]!.extensions![0]!.required = true;
  await save(required);
  expect((await validateMaterials(root, { validator })).diagnostics).toMatchObject([
    { severity: 'unavailable', code: 'extension-unavailable' },
  ]);
  const supported = await validateMaterials(root, {
    validator: { ...validator, extensions: ['detail'] },
  });
  expect(supported.passed).toBe(true);
});

it('validates texture references, required inputs, shader sources and per-file and scene budgets', async () => {
  const data = structuredClone(settings);
  data.materials[0]!.inputs = [{ name: 'map', type: 'texture2d', texture: 'absent' }];
  data.maxAssetBytes = 256;
  data.maxTotalBytes = pixels.length;
  await save(data);
  await writeFile(join(root, shader), 'broken source');
  const report = await validateMaterials(root, { validator });
  const codes = report.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
  expect(codes).toEqual(
    expect.arrayContaining([
      'missing-input',
      'missing-texture',
      'texture-reference',
      'asset-budget',
      'scene-budget',
      'invalid-shader-source',
    ]),
  );
  expect(report.diagnostics.find((d) => d.code === 'missing-input')).toMatchObject({
    file: metadata,
    input: 'tint',
    expected: 'vec4',
  });
  expect(report.diagnostics.find((d) => d.code === 'invalid-shader-source')).toMatchObject({
    file: shader,
    line: 1,
  });
  expect(report.bytes).toBe(pixels.length + 13);
  expect(report.passed).toBe(false);
});

it('keeps absent or stale shader evidence distinct from successful validation', async () => {
  const validate = vi.fn(() => Promise.reject(new Error('private validator output')));
  const rejected = await validateMaterials(root, { validator: { ...validator, validate } });
  expect(rejected.complete).toBe(false);
  expect(JSON.stringify(rejected)).not.toContain('private validator');
  const data = structuredClone(settings);
  data.shaders[0]!.sourceSha256 = 'e'.repeat(64);
  await save(data);
  expect(
    (await validateMaterials(root, { validator: { ...validator, validate } })).diagnostics.map(
      (d) => d.code,
    ),
  ).toContain('stale-shader');
  await save(settings);
  await writeFile(join(root, 'assets/srijika.disclosure.json'), '{"version":1,"excerpts":false}');
  expect(
    (await validateMaterials(root, { validator: { ...validator, validate } })).diagnostics.map(
      (d) => d.code,
    ),
  ).toContain('shader-unavailable');
  expect(validate).toHaveBeenCalledTimes(1);
  await rm(join(root, shader));
  expect((await validateMaterials(root, { validator })).diagnostics.map((d) => d.code)).toContain(
    'missing-shader',
  );
});

it('only returns verified copies, counts alternative savings once and rejects stale, linked and malformed inputs', async () => {
  const report = await validateMaterials(root, { suggestions: true, validator });
  expect(report.suggestions.map((s) => s.method)).toEqual(['gzip', 'opaque-rgb8']);
  const [gzip, opaque] = report.suggestions;
  expect(report.potentialBytes).toBe(pixels.length - gzip!.copyBytes);
  const copy = await verifiedAssetCopy(root, gzip!);
  expect(gunzipSync(copy)).toEqual(pixels);
  const rgb = await verifiedAssetCopy(root, opaque!);
  expect(rgb).toHaveLength(64 * 64 * 3);
  expect(await readdir(join(root, 'assets'))).toEqual(['base.rgba', 'color.wgsl']);
  const destination = join(root, 'prepared.rgb');
  await writeFile(destination, rgb, { flag: 'wx' });
  expect(await readFile(destination)).toEqual(Buffer.alloc(64 * 64 * 3, 255));
  expect(await readFile(join(root, asset))).toEqual(pixels);
  await expect(verifiedAssetCopy(root, { ...gzip!, copyBytes: 1 })).rejects.toThrow(/latest/);
  const changed = Buffer.from(pixels);
  changed[3] = 2;
  await writeFile(join(root, asset), changed);
  await expect(verifiedAssetCopy(root, gzip!)).rejects.toThrow(/latest/);
  expect(
    (await validateMaterials(root, { suggestions: true })).suggestions.map((s) => s.method),
  ).toEqual(['gzip']);
  await save({ ...settings, command: 'anything' });
  await expect(validateMaterials(root)).rejects.toThrow(/metadata/);
  await save(settings);
  await link(join(root, asset), join(root, 'linked'));
  await expect(validateMaterials(root)).rejects.toThrow();
});

it('measures fixture validation and detects each independently introduced defect', async () => {
  const start = performance.now();
  const clean = await validateMaterials(root, { validator, suggestions: true });
  const elapsedMs = performance.now() - start;
  expect(clean.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  let detected = 0;
  const cases: [string, (data: MaterialSettings) => void][] = [
    [
      'input-type',
      (data) => {
        data.materials[0]!.inputs[0]!.type = 'float';
      },
    ],
    [
      'unsupported-variant',
      (data) => {
        data.materials[0]!.variant = 'missing';
      },
    ],
    [
      'invalid-shader',
      (data) => {
        data.materials[0]!.shader = 'unknown';
      },
    ],
    [
      'texture-size',
      (data) => {
        data.textures![0]!.height = 63;
      },
    ],
    [
      'missing-input',
      (data) => {
        data.materials[0]!.inputs.shift();
      },
    ],
    [
      'asset-budget',
      (data) => {
        data.maxAssetBytes = 256;
      },
    ],
    ['missing-texture', () => {}],
  ];
  const check = performance.now();
  for (const [code, change] of cases) {
    const data = structuredClone(settings);
    change(data);
    await save(data);
    if (code === 'missing-texture') await rm(join(root, asset));
    const report = await validateMaterials(root, { validator });
    expect(report.passed).toBe(false);
    expect(report.diagnostics.some((d) => d.code === code && d.severity === 'error')).toBe(true);
    detected++;
  }
  const defectMs = performance.now() - check;
  if (process.env['SRIJIKA_MATERIAL_BENCHMARK'])
    console.info({
      elapsedMs,
      defectMs,
      detected,
      errors: cases.length,
      bytes: clean.bytes,
      potentialBytes: clean.potentialBytes,
      copies: clean.suggestions.map((s) => [s.method, s.copyBytes]),
    });
});
