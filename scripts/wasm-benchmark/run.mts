import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { open, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { promisify } from 'node:util';
import {
  compare,
  summary,
  profile,
  repeats,
  workload,
  checksum,
  validBuild,
  type Sample,
  type Scenario,
  type Report,
  type Build,
  type Artifact,
} from './report.mts';

const exec = promisify(execFile);
const source = '7aeb05abd7985944c757c5665ca3f4b5c7cc4ce2d96513ec6dea7e49c8b6c505';
const nativeFile = process.platform === 'win32' ? 'fixture.exe' : 'fixture';
const webFile = 'fixture.wasm';
const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

async function bytes(file: string, limit = 16 * 1024 * 1024) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size || stat.size > limit)
      throw new Error('Expected a bounded regular file.');
    const data = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await handle.read(data);
    if (bytesRead !== stat.size) throw new Error('File changed during review.');
    return data.subarray(0, stat.size);
  } finally {
    await handle.close();
  }
}
function inspect(data: Buffer): Artifact {
  return {
    sha256: sha(data),
    rawBytes: data.byteLength,
    gzipBytes: gzipSync(data, { level: 9 }).length,
  };
}

async function build(directory: string) {
  const code = await bytes(join(import.meta.dirname, 'fixture.rs'));
  if (sha(code) !== source) throw new Error('Review the fixture before building.');
  const { stdout } = await exec('rustc', ['-vV'], { timeout: 15000 });
  const build: Build = {
    workload,
    profile,
    source,
    compiler: stdout.split('\n')[0]!.trim(),
    nativeTarget: stdout.match(/^host: (.+)$/m)?.[1]?.trim() ?? '',
    webTarget: 'wasm32-unknown-unknown',
  };
  if (!validBuild(build)) throw new Error('Missing compiler information.');
  await mkdir(directory, { mode: 0o700 });
  const input = join(directory, 'fixture.rs');
  await writeFile(input, code, { flag: 'wx' });
  for (const [target, kind, file] of [
    [build.nativeTarget, 'bin', nativeFile],
    [build.webTarget, 'cdylib', webFile],
  ] as const) {
    await exec(
      'rustc',
      [
        ...profile,
        '--target',
        target,
        '--crate-type',
        kind,
        '--crate-name',
        'fixture',
        'fixture.rs',
        '-o',
        file,
      ],
      { cwd: directory, timeout: 60000 },
    );
  }
  await writeFile(join(directory, 'build.json'), JSON.stringify(build), { flag: 'wx' });
}

async function review(directory: string) {
  const build = JSON.parse((await bytes(join(directory, 'build.json'), 4096)).toString()) as Build;
  if (!validBuild(build) || build.source !== source)
    throw new Error('Unrecognized workload or profile.');
  const native = await bytes(join(directory, nativeFile)),
    browser = await bytes(join(directory, webFile));
  const info = { build, native: inspect(native), browser: inspect(browser) };
  return { native, browser, info, approval: sha(JSON.stringify(info)) };
}

function nativeSample(file: string): Promise<Sample> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(file, [], {
      cwd: tmpdir(),
      timeout: 10000,
      killSignal: 'SIGKILL',
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let output = '',
      startupUs: number | undefined;
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
      if (output.length > 200) {
        child.kill('SIGKILL');
        return;
      }
      if (startupUs === undefined && output.startsWith('ready\n')) {
        startupUs = Math.round((performance.now() - started) * 1000);
        child.stdin.end('init\n');
      }
    });
    child.on('close', (code) => {
      const match = /^ready\n([0-9]+) ([0-9]+)\n$/.exec(output);
      if (code !== 0 || !match || startupUs === undefined || Number(match[2]) !== checksum)
        return reject(new Error('Native fixture failed.'));
      resolve([startupUs, Number(match[1]), null, null, checksum]);
    });
  });
}

async function collect(artifact: Artifact, sample: () => Promise<Sample>): Promise<Scenario> {
  const samples: Sample[] = [];
  try {
    for (let i = 0; i <= repeats; i++) {
      const row = await sample();
      if (row[4] !== checksum) throw new Error('Incorrect workload result.');
      samples.push(row);
    }
    return { artifact, status: 'measured', samples };
  } catch (error) {
    const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
    return { artifact, status: missing ? 'runtime-missing' : 'failed', samples: [] };
  }
}

async function webSamples(
  data: Buffer,
  artifact: Artifact,
): Promise<{ version: string | null; scenario: Scenario }> {
  const browser = await import('@playwright/test')
    .then(({ chromium }) => chromium.launch({ headless: true, timeout: 15000 }))
    .catch(() => null);
  if (!browser)
    return { version: null, scenario: { artifact, status: 'runtime-missing', samples: [] } };
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
    const encoded = data.toString('base64');
    const scenario = await collect(artifact, async () => {
      const timer = setTimeout(() => {
        void browser.close().catch(() => {});
      }, 10000);
      try {
        return await page.evaluate((encoded): Sample => {
          const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
          const start = performance.now();
          const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
          const ready = performance.now();
          const { memory, initialize } = instance.exports;
          if (typeof initialize !== 'function') throw new Error();
          const read = () =>
            memory instanceof WebAssembly.Memory ? memory.buffer.byteLength : null;
          const before = read();
          const init = performance.now();
          const result = (initialize as () => number)();
          const done = performance.now();
          return [
            Math.round((ready - start) * 1000),
            Math.round((done - init) * 1000),
            before,
            read(),
            result,
          ];
        }, encoded);
      } finally {
        clearTimeout(timer);
      }
    });
    return { version: browser.version(), scenario };
  } finally {
    await browser.close();
  }
}

async function measure(directory: string, approval: string): Promise<Report> {
  const reviewed = await review(directory);
  if (reviewed.approval !== approval)
    throw new Error('Review both build digests before measurement.');
  const scratch = await mkdtemp(join(tmpdir(), 'wasm-review-'));
  try {
    const file = join(scratch, nativeFile);
    await writeFile(file, reviewed.native, { mode: 0o700, flag: 'wx' });
    const native = await collect(reviewed.info.native, () => nativeSample(file));
    const browser = await webSamples(reviewed.browser, reviewed.info.browser);
    const runtime = {
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0]?.model ?? '',
      node: process.version,
      browser: browser.version,
    };
    return { version: 1, build: reviewed.info.build, runtime, native, browser: browser.scenario };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function report(file: string) {
  return JSON.parse((await bytes(file, 256 * 1024)).toString()) as Report;
}
async function main() {
  const [action, input, other, ...extra] = process.argv.slice(2);
  if (
    !action ||
    !input ||
    extra.length ||
    other === '' ||
    (other !== undefined) !== ['measure', 'compare'].includes(action)
  )
    throw new Error('Check benchmark arguments.');
  if (action === 'inspect') return inspect(await bytes(input));
  if (action === 'build' || action === 'review') {
    if (action === 'build') await build(input);
    const { info, approval } = await review(input);
    return { ...info, approval };
  }
  if (action === 'measure') {
    const result = await measure(input, other!);
    const stats = summary(result);
    if (!stats.browser.growthBytes || !stats.native.repeats) process.exitCode = 1;
    return result;
  }
  if (action === 'summary') return summary(await report(input));
  if (action === 'compare') {
    const result = compare(await report(input), await report(other!));
    if (result.status !== 'within-tolerance') process.exitCode = 1;
    return result;
  }
  throw new Error('Choose build, review, inspect, measure, summary or compare.');
}
try {
  console.log(JSON.stringify(await main(), null, 2));
} catch (error) {
  console.error(
    error instanceof SyntaxError
      ? 'Malformed JSON input.'
      : error instanceof Error
        ? error.message
        : 'Benchmark unavailable.',
  );
  process.exitCode = 1;
}
