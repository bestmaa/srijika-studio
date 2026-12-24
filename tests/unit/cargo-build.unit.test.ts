import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import {
  planCargoBuild,
  runCargoBuild,
  type CargoBuildOptions,
  type CargoBuildHost,
  type CargoBuildMatrix,
  type CargoBuildStep,
  type CargoBuildTarget,
} from '../../packages/developer-engine/src/cargo-build';
import { runSrijikaCli } from '../../packages/cli/src/cli';

let home: string, root: string;
const command = promisify(execFile);
const tools = { compiler: 'rust-1.97.1', environment: 'locked-linux-v1' };
const generator = 'inline-wasm-v1';
const native: CargoBuildTarget = {
  id: 'host',
  platform: 'native',
  triple: 'x86_64-unknown-linux-gnu',
  profile: 'release',
  crate: 'host/Cargo.toml',
  target: 'host/src/main.rs',
};
const web: CargoBuildTarget = {
  id: 'browser',
  platform: 'web',
  triple: 'wasm32-unknown-unknown',
  profile: 'release',
  crate: 'web/Cargo.toml',
  target: 'web/src/lib.rs',
  generator,
  consumers: ['ui'],
};
const matrix: CargoBuildMatrix = { version: 1, ...tools, targets: [native, web] };
const options = { matrix, cache: 'local' } as const;
const source = 'shared/src/lib.rs';
const price = 'pub struct Money(pub u32); pub fn price()->Money { Money(42) }';
const ui = 'ui/index.js';
const encoder = new TextEncoder();
const host: CargoBuildHost = {
  fingerprints: () => Promise.resolve({ ...tools, generator }),
  build: (step, inputs) =>
    Promise.resolve(
      encoder.encode(JSON.stringify([step.id, step.inputRevision, [...inputs.keys()]])),
    ),
  verify: (_, artifact) => Promise.resolve(!!artifact.length),
};
async function put(path: string, text: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'cargo-build-')));
  vi.stubEnv('XDG_STATE_HOME', home);
  root = join(home, 'project');
  await put('Cargo.toml', '[workspace]\nmembers=["host","shared","web"]\nresolver="2"');
  for (const name of ['host', 'shared', 'web']) {
    const dependency = name === 'shared' ? '' : '[dependencies]\nshared={path="../shared"}\n';
    const lib = name === 'web' ? '[lib]\ncrate-type=["cdylib"]\n' : '';
    await put(
      name + '/Cargo.toml',
      `[package]\nname="${name}"\nversion="0.1.0"\nedition="2021"\n[features]\nextra=[]\n${lib}${dependency}`,
    );
  }
  await put(source, price);
  await put(native.target, 'fn main(){let _ = shared::price().0;}');
  await put(
    web.target,
    '#[no_mangle] pub extern "C" fn price() -> u32 { shared::price().0 + if cfg!(feature = "extra") { 5 } else { 0 } }',
  );
  await put(ui, 'export const page = "menu";');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});
async function run(config: CargoBuildOptions = options, adapter = host) {
  const plan = await planCargoBuild(root, config);
  const report = await runCargoBuild(root, { ...config, planId: plan.planId }, adapter);
  return { plan, ...report };
}
const hashes = (report: Awaited<ReturnType<typeof run>>) => report.results.map((r) => r.sha256);
it('selects independent releases and rebuilds bindings and consumers after changes to a shared exported type', async () => {
  const nativeOnly = await planCargoBuild(root, { ...options, platform: 'native', full: true });
  expect(nativeOnly.steps.map((s) => s.crate)).toEqual(['shared/Cargo.toml', native.crate]);
  const webOnly = await planCargoBuild(root, { ...options, platform: 'web', full: true });
  expect(webOnly.steps.map((s) => s.kind)).toEqual(['crate', 'crate', 'bindings', 'consumer']);
  const first = await run();
  expect(first.results.every((r) => r.cached && r.status === 'built')).toBe(true);
  expect(new Set(first.plan.steps.map((s) => s.output)).size).toBe(6);
  await put(ui, 'export const page = "orders";');
  const page = await run({ ...options, changed: [ui] });
  expect(page.results.map((r) => r.status)).toEqual(['restored', 'restored', 'restored', 'built']);
  expect(page.plan.steps.every((s) => s.target.platform === 'web')).toBe(true);
  await put(source, price.replace('pub u32', 'pub u64'));
  const shared = await run({ ...options, changed: [source] });
  expect(shared.results).toHaveLength(6);
  expect(shared.results.every((r) => r.status === 'built')).toBe(true);
  expect(hashes(shared)).toEqual(hashes(await run({ matrix, cache: 'off', full: true })));
}, 30000);

it('partitions compiler, environment, feature and generator inputs and guards against stale plans', async () => {
  const initial = await planCargoBuild(root, options);
  const same = (result: typeof initial) =>
    result.steps.map((step, i) => step.inputRevision === initial.steps[i]?.inputRevision);
  for (const changes of [{ compiler: 'rust-upgrade' }, { environment: 'new-host' }]) {
    expect(
      same(await planCargoBuild(root, { matrix: { ...matrix, ...changes } })).every((v) => !v),
    ).toBe(true);
  }
  for (const update of [
    { features: ['extra'] },
    { flags: ['-Copt-level=1'] },
    { profile: 'dev' as const },
    { triple: 'wasm32-wasip1' },
    { defaultFeatures: false },
  ]) {
    const plan = await planCargoBuild(root, {
      matrix: { ...matrix, targets: [native, { ...web, ...update }] },
    });
    expect(same(plan)).toEqual([true, true, false, false, false, false]);
  }
  const plan = await planCargoBuild(root, {
    matrix: { ...matrix, targets: [native, { ...web, generator: 'new-generator' }] },
  });
  expect(same(plan)).toEqual([true, true, true, true, false, false]);
  await put('srijika.web-bindings.json', '{"version":1,"bindings":[]}');
  expect(same(await planCargoBuild(root, options))).toEqual([true, true, true, true, false, false]);
  await expect(runCargoBuild(root, { ...options, planId: initial.planId }, host)).rejects.toThrow(
    /plan changed/,
  );
  const build = vi.fn(host.build.bind(host));
  await expect(
    run(options, {
      ...host,
      build,
      fingerprints: () => Promise.resolve({ ...tools, compiler: 'replacement' }),
    }),
  ).rejects.toThrow(/environment/);
  expect(build).not.toHaveBeenCalled();
}, 30000);

it('checks receipt ownership, requires verification on restore and fails closed after source mutation', async () => {
  const config = { ...options, platform: 'native' as const };
  const first = await run(config);
  const verify = vi.fn(() => Promise.resolve(false));
  await expect(run(config, { ...host, verify })).rejects.toThrow(/verification/);
  const archive = join(root, first.plan.steps[0]!.output, 'archive.bin');
  await writeFile(archive, 'unverified');
  const second = await run(config);
  expect(second.results[0]).toMatchObject({ status: 'built', cached: false });
  expect(await readFile(archive, 'utf8')).toBe('unverified');
  expect(hashes(second)).toEqual(hashes(first));
  const publish = vi.fn(() => Promise.resolve());
  await expect(
    run(
      { ...config, cache: 'off' },
      {
        ...host,
        publish,
        build: async () => {
          await put(source, price + '\n');
          return encoder.encode('stale');
        },
      },
    ),
  ).rejects.toThrow(/inputs changed/);
  expect(publish).not.toHaveBeenCalled();
}, 30000);

it('shows the same reviewed matrix in CLI preview, refuses untrusted settings and widens uncertainty', async () => {
  await put('srijika.cargo-build.json', JSON.stringify(matrix));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  expect(
    await runSrijikaCli(['workspace', 'build', root, '--cargo', '--platform', 'web', '--json']),
  ).toBe(0);
  const preview = await planCargoBuild(root, { platform: 'web' });
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toEqual(preview);
  await expect(
    runSrijikaCli(['workspace', 'build', root, '--cargo', '--apply', preview.planId]),
  ).rejects.toThrow();
  await expect(
    planCargoBuild(root, {
      matrix: { ...matrix, targets: [{ ...web, consumers: ['../outside'] }] },
    }),
  ).rejects.toThrow();
  await expect(
    planCargoBuild(root, { matrix: { ...matrix, targets: [{ ...native, features: ['absent'] }] } }),
  ).rejects.toThrow();
  await put('shared/build.rs', 'fn main() {}');
  const broad = await planCargoBuild(root, { ...options, changed: [ui] });
  expect(broad).toMatchObject({ fallback: true, mode: 'full', cache: 'off' });
  expect(broad.steps).toHaveLength(6);
  await put('srijika.disclosure.json', '{"version":1,"excludePaths":["shared"]}');
  await expect(planCargoBuild(root, options)).rejects.toThrow();
});

it.runIf(process.env['SRIJIKA_CARGO_BUILD_BENCHMARK'] === '1')(
  'compares verified native and browser binaries with a clean build',
  async () => {
    const scratch = join(home, 'work');
    await mkdir(scratch);
    const version = await command('rustc', ['--version']);
    const selected = { ...matrix, compiler: 'rust-' + version.stdout.split(' ')[1] };
    let peak = 0;
    const adapter: CargoBuildHost = {
      fingerprints: () => Promise.resolve({ ...tools, compiler: selected.compiler, generator }),
      build: async (step, inputs) => {
        const upstream = [...inputs.values()][0];
        if (step.kind === 'consumer')
          return Buffer.concat([upstream!, await readFile(join(root, ui))]);
        if (step.kind === 'bindings') {
          const module = new WebAssembly.Module(new Uint8Array(upstream!));
          if (!WebAssembly.Module.exports(module).some((e) => e.name === 'price'))
            throw new Error('Missing price export.');
          return encoder.encode(
            'export const moduleBytes="' + Buffer.from(upstream!).toString('base64') + '";\n',
          );
        }
        const { triple, profile, flags = [], features = [] } = step.target;
        const shared = step.crate === 'shared/Cargo.toml';
        const destination = join(
          scratch,
          shared ? 'libshared.rlib' : step.target.platform === 'web' ? 'web.wasm' : 'host',
        );
        const args = [
          '--edition=2021',
          '--target',
          triple,
          '--crate-name',
          shared ? 'shared' : step.target.id,
          '--crate-type',
          shared ? 'rlib' : step.target.platform === 'web' ? 'cdylib' : 'bin',
          '-Copt-level=' + (profile === 'release' ? '2' : '0'),
          ...flags,
          '-Cstrip=symbols',
          '-o',
          destination,
        ];
        if (!shared) {
          await writeFile(join(scratch, 'libshared.rlib'), upstream!);
          args.push('--extern', 'shared=' + join(scratch, 'libshared.rlib'));
          for (const feature of features) args.push('--cfg', 'feature="' + feature + '"');
        }
        const stats = join(scratch, 'rss');
        await command('/usr/bin/time', ['-f', '%M', '-o', stats, 'rustc', ...args, step.entry], {
          cwd: root,
          timeout: 30000,
        });
        peak = Math.max(peak, Number(await readFile(stats, 'utf8')));
        return readFile(destination);
      },
      verify: (step: CargoBuildStep, artifact) =>
        Promise.resolve(
          step.kind !== 'crate' ||
            step.crate !== web.crate ||
            WebAssembly.validate(new Uint8Array(artifact)),
        ),
    };
    async function measured(config: CargoBuildOptions) {
      peak = 0;
      const start = performance.now();
      const report = await run(config, adapter);
      const elapsedMs = performance.now() - start;
      let retained = 0;
      const cache = join(root, '.srijika/artifacts/cache');
      for (const dir of await readdir(cache))
        for (const file of await readdir(join(cache, dir)))
          retained += (await stat(join(cache, dir, file))).size;
      const result = (id: string) => report.results.find((r) => r.id === id)!.bytes;
      return {
        report,
        metrics: {
          elapsedMs,
          compilerPeakKiB: peak,
          hostHighWaterKiB: process.resourceUsage().maxRSS,
          retained,
          reused: report.results.filter((r) => r.id.includes('/crate/') && r.status === 'restored')
            .length,
          native: result('host/crate/' + native.crate),
          wasm: result('browser/crate/' + web.crate),
        },
      };
    }
    const cold = await measured({ ...options, matrix: selected });
    const warm = await measured({ ...options, matrix: selected });
    expect(hashes(cold.report)).toEqual(hashes(warm.report));
    expect(warm.metrics.reused).toBe(4);
    const changed = {
      ...selected,
      targets: [native, { ...web, features: ['extra'], flags: ['-Copt-level=1'] }],
    };
    const configured = await measured({ ...options, matrix: changed });
    const clean = await measured({ matrix: changed, cache: 'off' });
    expect(hashes(configured.report)).toEqual(hashes(clean.report));
    expect(hashes(configured.report)[3]).not.toBe(hashes(warm.report)[3]);
    expect(configured.metrics.reused).toBe(2);
    console.info({
      cold: cold.metrics,
      warm: warm.metrics,
      configured: configured.metrics,
      clean: clean.metrics,
    });
  },
  90000,
);
