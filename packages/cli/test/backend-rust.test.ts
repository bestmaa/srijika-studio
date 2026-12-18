import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

const check = (...args: string[]) => runSrijikaCli(['backend', 'check', ...args]);

it('inspects Rust sources offline without evaluating Cargo, route handlers or the server', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'cli-rust-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  await mkdir(join(root, 'src'));
  const files = {
    'Cargo.toml': '[package]\nname="kitchen"\nversion="0.1.0"\n[dependencies]\naxum="0.8"',
    'build.rs': 'fn main(){ panic!("must not run") }',
    'src/main.rs': 'use axum::Router;\n#[tokio::main]\nasync fn main() { let _app=Router::new(); }',
    'srijika.rust.json': JSON.stringify({
      version: 1,
      edges: [{ file: 'src/main.rs', line: 2, targets: [] }],
    }),
  };
  await Promise.all(Object.entries(files).map(([file, text]) => writeFile(join(root, file), text)));
  const before = await readdir(root, { recursive: true });
  expect(await check(root, '--architecture-only', '--json')).toBe(0);
  const report = String(log.mock.lastCall?.[0]);
  expect(JSON.parse(report)).toMatchObject({
    files: [{ path: 'build.rs' }, { path: 'src/main.rs', meaningfulLines: 3 }],
    diagnostics: [],
  });
  expect(report).not.toContain('must not run');
  expect(await check(root, '--architecture-only', '--target', 'rust', '--json')).toBe(0);
  expect(log.mock.lastCall?.[0]).toBe(report);
  expect(await readdir(root, { recursive: true })).toEqual(before);
  for (const [file, text] of Object.entries(files))
    expect(await readFile(join(root, file), 'utf8')).toBe(text);
  await writeFile(join(root, 'srijika.rust.json'), '{"version":1}');
  expect(await check(root, '--architecture-only', '--target', 'rust', '--json')).toBe(1);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
    diagnostics: [{ code: 'backend/rust-edge', line: 2 }],
  });
  await writeFile(join(root, 'srijika.rust.json'), '{"version":1,"extra":true}');
  await expect(check(root, '--architecture-only', '--target', 'rust')).rejects.toThrow(
    /srijika.rust.json/,
  );
});

it('rejects unknown or misplaced target choices', async () => {
  await expect(check('--target', 'rust')).rejects.toThrow(/architecture-only/);
  await expect(check('--architecture-only', '--target', 'unknown')).rejects.toThrow(
    /typescript, rust, go or python/,
  );
});
