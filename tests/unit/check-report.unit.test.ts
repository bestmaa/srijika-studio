import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { writeSrijikaProject } from '../../packages/project-scaffold/src';
import type { checkReport } from '../../packages/developer-engine/src';

type Report = Awaited<ReturnType<typeof checkReport>>;
let home: string, root: string;
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'check-report-')));
  vi.stubEnv('XDG_CACHE_HOME', home);
  root = join(home, 'app');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

async function cli(...args: string[]) {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const start = performance.now();
    const exit = await runSrijikaCli(args);
    const ms = performance.now() - start;
    const text = String(output.mock.lastCall?.[0]);
    return { exit, text, bytes: Buffer.byteLength(text), ms };
  } finally {
    output.mockRestore();
  }
}

async function report(...args: string[]) {
  const result = await cli(...args, '--report');
  const payload = JSON.parse(result.text) as Report;
  expect(result.exit).toBe(payload.status === 'passed' ? 0 : 1);
  expect(result.bytes).toBeLessThanOrEqual(8192);
  expect(result.text).not.toContain(home);
  return { ...result, payload };
}

const ui = 'src/features/home/Home.ui.tsx';
async function project() {
  await writeSrijikaProject(root, { projectName: 'check-demo', displayName: 'Checks' });
  return readFile(join(root, ui), 'utf8');
}

it('keeps ownership, visual diagnostics and their follow-ups independent', async () => {
  const before = await project();
  const code = ['check', root, '--code', '--history', 'save'];
  expect((await report(...code)).payload).toMatchObject({
    status: 'passed',
    history: { lastVerified: null },
  });
  await writeFile(
    join(root, ui),
    "import './home.logic';\n" + before.replace('<header ', '<select /><header '),
  );
  await writeFile(join(root, 'src/features/home/home.logic.ts'), 'export {};');
  await writeFile(join(root, 'src/home.test.ts'), "import './features/home/Home.ui';");
  const failure = await report(...code);
  expect(failure.payload).toMatchObject({
    status: 'failed',
    profile: 'code',
    counts: { visual: 0 },
    history: { priorMatches: 0, lastVerified: { edits: { modified: 1 } } },
  });
  expect(failure.payload.observations[0]).toMatchObject({
    layer: 'code',
    code: 'SRIJIKA-ARCH-UI-RUNTIME-IMPORT',
    file: ui,
    line: 1,
    owner: 'src/features/home',
    linkedTests: ['src/home.test.ts'],
  });
  expect(failure.payload.possibleCauses[0]).toEqual({
    observation: 0,
    basis: 'changed-since-verification',
  });
  expect((await report(...code)).payload.history.priorMatches).toBe(1);
  const visual = await report('check', root, '--visual', '--history', 'save');
  expect(visual.payload).toMatchObject({
    status: 'failed',
    profile: 'visual',
    counts: { code: 0 },
    history: { lastVerified: null },
  });
  expect(visual.payload.observations[0]?.layer).toBe('visual');
  const combined = await report('check', root, '--all', '--edited', ui + ':1');
  expect(combined.payload.observations[0]?.layer).toBe('code');
  expect(combined.payload.counts['visual']).toBeGreaterThan(0);
  expect(combined.payload.possibleCauses[0]?.basis).toBe('edited-line');
  expect(combined.payload.followUp).toEqual([
    'srijika check --code',
    'srijika check --visual',
    'srijika check --all',
  ]);
  await writeFile(join(root, ui), before.replace('<header ', '<select /><header '));
  expect((await report(...code)).payload.status).toBe('passed');
  expect((await report('check', root)).payload.status).toBe('failed');
});

it('fails closed on withheld locations, separates policies, and stores only digests and counts', async () => {
  const source = await project();
  const args = ['check', root, '--visual', '--history', 'save'];
  await report(...args);
  await writeFile(join(root, ui), source.replace('<header ', '<select /><header '));
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: ['src/features/home'] }),
  );
  const restricted = await report(...args, '--edited', ui);
  expect(restricted.payload).toMatchObject({
    status: 'failed',
    observations: [],
    possibleCauses: [],
    history: { lastVerified: null },
  });
  expect(restricted.payload.withheld).toBeGreaterThan(0);
  expect(restricted.text).not.toContain('Home.ui.tsx');
  const dir = join(home, '.srijika-graph-cache');
  const file = join(
    dir,
    (await readdir(dir)).find((name) => name.startsWith('report-'))!,
  );
  expect(await readFile(file, 'utf8')).not.toMatch(/home|src|SRIJIKA|header|visual|tsx/);
  await writeFile(file, 'broken');
  expect((await report(...args)).payload.history.priorMatches).toBe(0);
  expect((await report('check', root, '--history', 'clear')).payload.history.storage).toBe(
    'cleared',
  );
  expect(await readdir(dir)).toEqual([]);
});

async function nodeProject() {
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'srijika.config.json'), '{}');
  await writeFile(join(root, 'src/price.mjs'), 'export const cost=5;');
  return ['affected-tests', 'src/price.mjs', '--runner', 'node', '--project', root];
}

it.each([false, true])(
  'retains the original failed assertion when a separate rerun passes=%s',
  async (intermittent) => {
    const args = await nodeProject();
    const file = 'src/price.test.mjs';
    await writeFile(
      join(root, file),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import {existsSync,writeFileSync} from 'node:fs';",
        "import {cost} from './price.mjs';",
        "test('private test name',()=>{",
        '  assert.equal(process.cwd(), ' +
          JSON.stringify(root) +
          "); const prior=existsSync('ran');",
        "  writeFileSync('ran','1');",
        '  assert.equal(cost, ' + (intermittent ? 'prior?5:6' : '6') + ",'private failure');",
        '});',
      ].join('\n'),
    );
    const plain = await report(...args);
    expect(plain.exit).toBe(1);
    expect(plain.payload.investigation).toBeUndefined();
    expect(plain.payload.observations[0]).toMatchObject({
      layer: 'test',
      file,
      line: 8,
      related: 'src/price.mjs',
    });
    expect(plain.text).not.toMatch(/private|test name|\.stack/);
    await rm(join(root, 'ran'));
    const result = await report(
      ...args,
      '--investigate',
      '--edited',
      'src/price.mjs',
      '--history',
      'save',
    );
    expect(result.exit).toBe(1);
    expect(result.payload).toMatchObject({
      status: 'failed',
      execution: { success: false, failed: 1 },
      investigation: { success: intermittent },
      history: { lastVerified: null },
    });
    expect(result.payload.possibleCauses[0]?.basis).toBe('related-edit');
    expect(result.payload.observations).toEqual(plain.payload.observations);
  },
);

it('does not run tests for incomplete selections or invalid investigation requests', async () => {
  const args = await nodeProject();
  const blocked = await report(...args, '--investigate');
  expect(blocked.payload.status).toBe('incomplete');
  expect(blocked.payload.execution).toBeUndefined();
  expect(blocked.payload.investigation).toBeUndefined();
  await expect(cli(...args, '--investigate')).rejects.toThrow(/report/);
  await expect(cli('check', root, '--edited', 'src/price.mjs')).rejects.toThrow(/report/);
  await expect(report('check', root, '--edited', '../out')).rejects.toThrow(/relative/);
});

it('measures seeded contract failures against the full check', async () => {
  const args = ['backend', 'check', root, '--json'];
  const filename = (i: number) => 'src/features/item' + i + '/item' + i + '.resource.ts';
  async function catalog(seed?: number) {
    for (let i = 0; i < 24; i++) {
      const broken = seed !== undefined && (i < 20 || i === seed);
      const folder = join(root, 'src/features/item' + i);
      await mkdir(folder, { recursive: true });
      await writeFile(
        join(root, filename(i)),
        [
          'export default {',
          " id:'item" + i + "',",
          " fields:{ id:{type:'uuid',primary:true},",
          " note:{type:'" + (broken ? 'unknown' : 'text') + "'} },",
          " operations:{list:{policy:'reader'}}",
          '} as const;',
        ].join('\n'),
      );
    }
  }
  await catalog();
  expect((await report(...args, '--history', 'save')).payload.status).toBe('passed');
  const full = { correct: 0, bytes: 0, ms: 0 },
    compact = { correct: 0, bytes: 0, ms: 0 };
  for (const seed of [20, 21, 22, 23]) {
    await catalog(seed);
    const edited = filename(seed);
    const runFull = () => cli(...args);
    const runReport = () => report(...args, '--edited', edited, '--history', 'save');
    const early = seed % 2 === 0 ? await runReport() : undefined;
    const original = await runFull();
    const result = early ?? (await runReport());
    expect(original.exit).toBe(1);
    const detail = JSON.parse(original.text) as { diagnostics: { file: string; line: number }[] };
    expect(result.payload).toMatchObject({
      status: 'failed',
      counts: { errors: detail.diagnostics.length },
      history: { lastVerified: { edits: { modified: 21 } } },
    });
    expect(result.payload.observations[0]).toMatchObject({
      file: edited,
      line: 4,
      owner: 'src/features/item' + seed,
    });
    expect(result.payload.omitted).toBeGreaterThan(0);
    expect(result.bytes).toBeLessThan(original.bytes);
    for (const [metrics, measurement, top] of [
      [full, original, detail.diagnostics[0]],
      [compact, result, result.payload.observations[0]],
    ] as const) {
      metrics.correct += Number(top?.file === edited && top.line === 4);
      metrics.bytes += measurement.bytes;
      metrics.ms += measurement.ms;
    }
  }
  if (process.env['SRIJIKA_CHECK_BENCHMARK']) console.info({ full, compact });
}, 30000);
