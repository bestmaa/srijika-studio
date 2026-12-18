import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

async function setup() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'python types ')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const checker = join(root, 'custom checker.mjs');
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'src/example.py'), 'def hello() -> str:\n    return "world"\n');
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const run = (...args: string[]) =>
    runSrijikaCli(['backend', 'types', root, '--target', 'python', '--json', ...args]);
  return {
    root,
    checker,
    run,
    report: () => JSON.parse(String(log.mock.lastCall?.[0])) as unknown,
  };
}

it('runs the explicitly chosen checker with a strict temporary profile', async () => {
  const { checker, root, run, report } = await setup();
  const script = [
    'import { readFileSync } from "node:fs";',
    'const [option, project, format] = process.argv.slice(2);',
    'const config = JSON.parse(readFileSync(project));',
    'if (option !== "--project" || format !== "--outputjson") process.exit(2);',
    'if (config.typeCheckingMode !== "strict" || config.include.length !== 1) process.exit(2);',
    'console.log(JSON.stringify({summary: {filesAnalyzed:1,errorCount:0}, generalDiagnostics:[]}));',
  ].join('\n');
  await writeFile(checker, script);
  expect(await run('--checker', checker)).toBe(0);
  expect(report()).toEqual({
    target: 'python',
    profile: 'strict',
    files: ['src/example.py'],
    diagnostics: [],
  });
  await writeFile(join(root, 'src/example.py'), 'def hello():\n    return "world"\n');
  expect(await run('--checker', checker)).toBe(1);
  expect(report()).toMatchObject({
    diagnostics: [
      { code: 'backend/python-return-type', file: 'src/example.py', line: 1, column: 5 },
    ],
  });
});

it('fails closed on missing options, checker errors and malformed output', async () => {
  const { checker, run } = await setup();
  await expect(run()).rejects.toThrow(/checker/);
  await expect(run('--checker', './local')).rejects.toThrow(/absolute/);
  await expect(run('--checker', checker, '--force')).rejects.toThrow(/force/);
  await writeFile(checker, 'process.exit(2);');
  await expect(run('--checker', checker)).rejects.toThrow(/checker failed/);
  await writeFile(checker, 'console.log("not JSON");');
  await expect(run('--checker', checker)).rejects.toThrow(/JSON report/);
});
