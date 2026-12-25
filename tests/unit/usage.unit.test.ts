import { Socket } from 'node:net';
import {
  chmod,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  stat,
  rm,
  writeFile,
  symlink,
  link,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { srijikaMarkUri } from '../../packages/developer-engine/src/brand';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { readUsage, saveUsage, type Sample } from '../../packages/cli/src/usage-store';
import type { UsageSummary } from '../../packages/cli/src/usage-summary';

let base: string, root: string, state: string;
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'srijika-usage-')));
  vi.stubEnv('XDG_STATE_HOME', base);
  root = join(base, 'private-project');
  state = join(base, '.srijika-usage-v1');
  await mkdir(root);
  await writeFile(
    join(root, 'srijika.config.json'),
    '{"sourceOfTruth":"tsx","entry":"private.ui.tsx"}',
  );
  await writeFile(join(root, 'private.ui.tsx'), "export const message='secret-credential 🥝';");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(base, { recursive: true, force: true });
});

async function invoke(...args: string[]) {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(await runSrijikaCli([...args, '--project', root])).toBe(0);
    return String(output.mock.lastCall?.[0]);
  } finally {
    output.mockRestore();
  }
}
async function report(...args: string[]) {
  return JSON.parse(await invoke('usage', 'show', '--json', ...args)) as UsageSummary;
}

it('keeps default inspection private and counts the exact opt-in response', async () => {
  const args = ['context', 'private.ui.tsx', '--json'];
  const page = await invoke(...args);
  expect((await report()).totals).toMatchObject({ count: 0, costUSD: null });
  expect(await invoke('usage', '--format', 'html')).toContain('No usage recorded');
  expect(await readdir(base)).toEqual(['private-project']);
  expect(await invoke(...args, '--record')).toBe(page);
  const graph = await invoke('context', '--graph', '--record');
  const results = await report();
  expect(results.totals).toMatchObject({
    count: 2,
    costUSD: null,
    bytes: Buffer.byteLength(page + graph),
    unpriced: 2,
  });
  expect(results.totals.reused).toBeGreaterThan(0);
  const context = await report('--task', 'context', '--input-rate', '1');
  const estimate = Math.ceil(Buffer.byteLength(page) / 3);
  expect(context.totals).toMatchObject({
    count: 1,
    estimatedTokens: estimate,
    costUSD: estimate / 1e6,
  });
  expect(results.byTask.map((row) => row.task)).toEqual(['context', 'graph']);
  const names = await readdir(state);
  expect(names).toHaveLength(1);
  expect(names[0]).toMatch(/^[a-f0-9]{64}\.jsonl$/);
  const raw = await readFile(join(state, names[0]!), 'utf8');
  for (const value of [root, 'private-project', 'private.ui.tsx', 'secret-credential', 'source'])
    expect(raw).not.toContain(value);
  expect(await invoke('usage', '--format', 'html')).toContain('Unavailable');
  await invoke('usage', 'clear');
  expect((await report()).totals.count).toBe(0);
});

it('separates measured counts, applies current rates and refuses incomplete totals', async () => {
  const args = [
    'usage',
    'record',
    '--task',
    'review',
    '--input',
    '2000',
    '--output',
    '500',
    '--cached',
    '1000',
    '--elapsed-ms',
    '132',
  ];
  await invoke(...args);
  const rates = ['--input-rate', '1', '--output-rate', '3', '--cached-rate', '0.5'];
  expect((await report()).totals.costUSD).toBeNull();
  expect((await report(...rates.slice(0, 4))).totals.costUSD).toBeNull();
  expect((await report(...rates)).totals).toMatchObject({
    input: 2000,
    cached: 1000,
    output: 500,
    elapsedMs: 132,
    costUSD: 0.004,
    estimatedTokens: null,
  });
  expect((await report(...rates.slice(0, 5), '2')).totals.costUSD).toBeCloseTo(0.0055, 7);
  await invoke('usage', 'record', '--task', 'tests', '--input', '0');
  const totals = (await report(...rates)).totals;
  expect(totals.unpriced).toBe(1);
  expect(totals.costUSD).toBeNull();
  const html = await invoke('usage', '--format', 'html', ...rates);
  expect(html).toContain('Measured tokens');
  expect(html).toContain('<img src="' + srijikaMarkUri + '"');
  expect(html).toContain('<link rel="icon" href="' + srijikaMarkUri + '"');
  expect(html).toContain("default-src 'none'; img-src data:");
  expect(html).not.toMatch(/<script|https?:|private-project/);
  await expect(invoke('usage', 'record', '--task', '<script>', '--input', '0')).rejects.toThrow(
    /task/,
  );
  await expect(invoke('usage', 'record', '--task', 'review', '--input', 'NaN')).rejects.toThrow(
    /numeric/,
  );
  await expect(invoke('usage', '--output-rate', '-1')).rejects.toThrow();
});

it('isolates parallel records by project, rejects unexpected fields and clears only the selected project', async () => {
  const original = root;
  const args = ['usage', 'record', '--task', 'build', '--output', '15', '--json'];
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await Promise.all(Array.from({ length: 5 }, () => runSrijikaCli([...args, '--project', root])));
  } finally {
    log.mockRestore();
  }
  expect((await report()).totals.count).toBe(5);
  const [name] = await readdir(state);
  root = join(base, 'second');
  await mkdir(root);
  expect((await report()).totals.count).toBe(0);
  await invoke(...args);
  await invoke('usage', 'clear');
  root = original;
  expect((await report()).totals.count).toBe(5);
  await writeFile(join(state, name!), '{"prompt":"private words"}');
  await expect(report()).rejects.toThrow('Invalid usage history.');
  await invoke('usage', 'clear');
  expect(await readdir(state)).toEqual([]);
});

it('keeps history readable when parallel commands compete for the last record', async () => {
  const row: Sample = {
    task: 'tests',
    at: 42,
    input: 1,
    output: 2,
    cached: 0,
    elapsedMs: 3,
    bytes: null,
    parsed: null,
    reused: null,
  };
  await saveUsage(root, row);
  const [name] = await readdir(state);
  const file = join(state, name!);
  const line = await readFile(file, 'utf8');
  const limit = 2 * 1024 * 1024;
  await writeFile(file, line.padStart(limit - Buffer.byteLength(line), ' '));
  const writes = await Promise.allSettled(Array.from({ length: 5 }, () => saveUsage(root, row)));
  expect(writes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  for (const result of writes) {
    if (result.status === 'rejected') expect(String(result.reason)).toContain('history is full');
  }
  expect((await stat(file)).size).toBe(limit);
  expect(await readUsage(root)).toEqual([row, row]);
  expect(await readdir(state)).toEqual([name]);
});

it('does not follow symbolic or hard links into other files', async () => {
  const args = ['usage', 'record', '--task', 'review', '--input', '123'];
  await invoke(...args);
  const [name] = await readdir(state);
  const file = join(state, name!),
    outside = join(base, 'outside');
  await writeFile(outside, 'unchanged');
  await rm(file);
  await symlink(outside, file);
  await expect(invoke(...args)).rejects.toThrow(/symbolic/);
  await expect(invoke('usage', 'clear')).rejects.toThrow(/symbolic/);
  await rm(file);
  await link(outside, file);
  await expect(invoke(...args)).rejects.toThrow();
  expect(await readFile(outside, 'utf8')).toBe('unchanged');
});

it('requires local opt-in, supports per-call overrides and keeps history independent', async () => {
  const status = async () =>
    JSON.parse(await invoke('usage', 'status', '--json')) as { enabled: boolean };
  expect((await status()).enabled).toBe(false);
  expect(await readdir(base)).toEqual(['private-project']);
  await invoke('usage', 'enable');
  expect(await status()).toMatchObject({ enabled: true, localOnly: true });
  const page = await invoke('context', 'private.ui.tsx', '--json');
  expect(await invoke('context', 'private.ui.tsx', '--json', '--no-record')).toBe(page);
  await invoke('context', '--graph', '--record');
  expect((await report()).totals.count).toBe(2);
  await expect(invoke('context', 'private.ui.tsx', '--record', '--no-record')).rejects.toThrow(
    /either/,
  );
  expect((await report()).totals.count).toBe(2);
  await invoke('usage', 'clear');
  expect((await status()).enabled).toBe(true);
  await invoke('context', '--graph');
  await invoke('usage', 'disable');
  await invoke('context', '--graph');
  expect((await report()).totals.count).toBe(1);
  expect((await status()).enabled).toBe(false);
  await invoke('context', '--graph', '--record');
  expect((await report()).totals.count).toBe(2);
});

it('scopes simultaneous preferences to one checkout and refuses storage inside it', async () => {
  const { usagePreference } = await import('../../packages/developer-engine/src/local/usage-store');
  const nested = join(root, 'nested');
  await mkdir(nested);
  await Promise.all(Array.from({ length: 4 }, () => usagePreference(root, true)));
  expect(await usagePreference(root)).toBe(true);
  expect(await usagePreference(nested)).toBe(false);
  const names = await readdir(state);
  expect(names).toHaveLength(1);
  const saved = await readFile(join(state, names[0]!), 'utf8');
  expect(saved).toMatch(/^\{"version":1,"identity":"[a-f0-9]{64}"\}\n$/);
  expect(saved).not.toContain(root);
  await rm(root, { recursive: true });
  await mkdir(root);
  expect(await usagePreference(root)).toBe(false);
  vi.stubEnv('XDG_STATE_HOME', root);
  await expect(usagePreference(root, true)).rejects.toThrow(/outside/);
  expect(await readdir(root)).toEqual([]);
});

it('does not collect implicitly when local state cannot be opened', async () => {
  const blocked = join(base, 'not-a-directory');
  await writeFile(blocked, 'unavailable');
  vi.stubEnv('XDG_STATE_HOME', blocked);
  await invoke('context', '--graph');
  await expect(invoke('usage', 'enable')).rejects.toThrow();
  expect(await readFile(blocked, 'utf8')).toBe('unavailable');
});
it('records a local context without opening a network connection', async () => {
  const sockets = vi.spyOn(Socket.prototype, 'connect');
  const requests = vi.spyOn(globalThis, 'fetch');
  try {
    await invoke('usage', 'enable');
    await invoke('context', 'private.ui.tsx', '--compact-v2');
    expect((await report()).totals.count).toBe(1);
    await invoke('usage', 'disable');
    expect(requests).not.toHaveBeenCalled();
    expect(sockets).not.toHaveBeenCalled();
  } finally {
    requests.mockRestore();
    sockets.mockRestore();
  }
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'keeps context available when the state directory becomes read-only',
  async () => {
    await invoke('usage', 'enable');
    await chmod(state, 0o500);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await invoke('context', '--graph');
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('recording unavailable'));
      expect((await report()).totals.count).toBe(0);
      await expect(invoke('context', '--graph', '--record')).rejects.toThrow();
    } finally {
      await chmod(state, 0o700);
      warning.mockRestore();
    }
  },
);
it.each(['.git', 'srijika.workspace.json'])(
  'keeps a nested app preference outside %s',
  async (marker) => {
    await writeFile(join(base, marker), '{}');
    await expect(invoke('usage', 'enable')).rejects.toThrow(/outside/);
    expect(await readdir(base)).not.toContain('.srijika-usage-v1');
  },
);

it('rechecks local permission when a delayed automatic event arrives after disable', async () => {
  const { captureContextUsage } = await import('../../packages/cli/src/usage');
  await invoke('usage', 'enable');
  await invoke('usage', 'disable');
  await captureContextUsage(root, 'pending', 30, undefined, 'context', 'auto');
  expect((await report()).totals.count).toBe(0);
  expect(await readdir(state)).toEqual([]);
});
