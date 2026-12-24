import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectBackend } from '@srijika/developer-engine';
import { afterEach, expect, it, vi } from 'vitest';
import { backendCheckSummary } from '../src/backend-summary.js';
import { runSrijikaCli } from '../src/cli.js';
import { resourceCount, writeCatalog } from './backend-summary-fixture.mts';

const check = (...args: string[]) => runSrijikaCli(['backend', 'check', ...args]);

afterEach(() => {
  vi.restoreAllMocks();
});

it.each([false, true])('keeps backend output and status compatible (broken=%s)', async (broken) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'check-catalog-')));
  const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    await writeCatalog(root, broken);
    const result = await inspectBackend(root);
    const code = broken ? 1 : 0;
    if (broken) expect(result.diagnostics.length).toBeGreaterThan(8);
    else expect(result.model?.resources).toHaveLength(resourceCount);
    expect(await check(root)).toBe(code);
    if (broken) {
      expect(error.mock.calls).toEqual(
        result.diagnostics.map(({ file, line, column, code, message }) => [
          `${file}:${line}:${column} ${code} ${message}`,
        ]),
      );
    } else expect(output).toHaveBeenCalledExactlyOnceWith('Backend resources: ' + resourceCount);
    output.mockClear();
    expect(await check(root, '--json')).toBe(code);
    const full = JSON.stringify(result, null, 2);
    expect(output).toHaveBeenCalledExactlyOnceWith(full);
    output.mockClear();
    expect(await check('--summary', root, '--json')).toBe(code);
    const summary = output.mock.calls[0]?.[0] as string;
    expect(output).toHaveBeenCalledTimes(1);
    expect(JSON.parse(summary)).toEqual({
      version: 1,
      status: broken ? 'failed' : 'passed',
      resourceCount: broken ? null : resourceCount,
      diagnosticCount: result.diagnostics.length,
      diagnostics: result.diagnostics.slice(0, 8),
      truncated: broken,
      detail: 'srijika backend check --json',
    });
    expect(Buffer.byteLength(summary)).toBeLessThan(Buffer.byteLength(full) / 3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('returns a nonzero incomplete report when inspection cannot start', async () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const root = await mkdtemp(join(tmpdir(), 'missing-api-'));
  try {
    expect(await check(root, '--json', '--summary')).toBe(1);
    expect(JSON.parse(output.mock.calls[0]?.[0] as string)).toMatchObject({
      status: 'incomplete',
      resourceCount: null,
      diagnosticCount: null,
      diagnostics: [],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('marks clipped diagnostic fields even on a single finding and preserves the original', () => {
  const long = 'a'.repeat(318) + '🎨'.repeat(1024);
  const entry = { line: 1, column: 2, start: 1, end: 4, code: long, file: long, message: long };
  const report = backendCheckSummary({ model: null, diagnostics: [entry] });
  expect(report).toMatchObject({ status: 'failed', diagnosticCount: 1, truncated: true });
  expect(report.diagnostics[0]?.message).toBe('a'.repeat(318) + '…');
  expect(report.diagnostics[0]?.file).toHaveLength(240);
  expect(report.diagnostics[0]?.code).toHaveLength(80);
  expect(entry.message).toBe(long);
  expect(backendCheckSummary({ model: null, diagnostics: [] }).status).toBe('incomplete');
});

it('rejects unsupported summary modes before inspection', async () => {
  await expect(check('--summary')).rejects.toThrow('--json');
  await expect(check('--json', '--summary', '--architecture-only')).rejects.toThrow(
    '--architecture-only',
  );
  await expect(check('--json', '--summary=true')).rejects.toThrow('does not accept a value');
});
