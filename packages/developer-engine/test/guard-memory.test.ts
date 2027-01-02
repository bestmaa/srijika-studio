import {
  chmod,
  cp,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  guardRevision,
  readGuardMemory,
  rememberGuardDecision,
  saveGuardEvidence,
  type GuardEvidence,
} from '../src/guard/memory.js';

let fixture: string;
let checkout: string;
let state: string;

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(tmpdir(), 'srijika-guard-memory-')));
  checkout = join(fixture, 'project');
  state = join(fixture, 'state');
  await Promise.all([mkdir(checkout), mkdir(state, { mode: 0o700 })]);
  vi.stubEnv('XDG_STATE_HOME', state);
  await writeFile(join(checkout, 'package.json'), '{"name":"test-project"}');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(fixture, { recursive: true, force: true });
});

async function evidence(): Promise<GuardEvidence> {
  return {
    revision: await guardRevision(checkout),
    policyId: 'a'.repeat(64),
    architecture: true,
    tests: 'passed',
    count: 2,
    scope: 'full',
  };
}

async function memoryFolder() {
  const base = join(state, '.srijika-guard-v1');
  const [scope] = await readdir(base);
  return join(base, scope!);
}

describe('Guard memory', () => {
  it('reloads decisions and evidence from private local storage', async () => {
    const record = await evidence();
    await Promise.all([
      rememberGuardDecision(checkout, 'Keep feature boundaries local.'),
      rememberGuardDecision(checkout, 'Use the existing workspace layout.'),
      saveGuardEvidence(checkout, record),
    ]);
    vi.resetModules();
    const { readGuardMemory: reopened } = await import('../src/guard/memory.js');
    expect(await reopened(checkout)).toEqual({
      decisions: ['Keep feature boundaries local.', 'Use the existing workspace layout.'],
      evidence: record,
      stale: false,
    });
    expect(await guardRevision(checkout)).toBe(record.revision);
    expect(await readdir(checkout)).toEqual(['package.json']);

    if (process.platform !== 'win32') {
      const folder = await memoryFolder();
      expect((await stat(folder)).mode & 0o777).toBe(0o700);
      for (const name of await readdir(folder))
        expect((await stat(join(folder, name))).mode & 0o777).toBe(0o600);
    }
  });

  it('uses one memory scope per checkout even when project inputs are identical', async () => {
    const record = await evidence();
    await rememberGuardDecision(checkout, 'Keep migrations under review.');
    await saveGuardEvidence(checkout, record);

    const another = join(fixture, 'project-copy');
    await cp(checkout, another, { recursive: true });
    expect(await guardRevision(another)).not.toBe(record.revision);
    expect(await readGuardMemory(another)).toEqual({ decisions: [], evidence: null, stale: false });

    await rename(checkout, join(fixture, 'old-project'));
    await cp(another, checkout, { recursive: true });
    expect(await readGuardMemory(checkout)).toEqual({
      decisions: [],
      evidence: null,
      stale: false,
    });
  });

  it('invalidates on edited inputs, untracked tests, renames, deletions, and policy changes', async () => {
    const lockfile = join(checkout, 'pnpm-lock.yaml');
    const test = join(checkout, 'token.test.ts');
    const renamed = join(checkout, 'secrets.test.ts');
    const policy = join(checkout, 'srijika.guard.json');
    const note = 'Keep feature boundaries local.';
    await rememberGuardDecision(checkout, note);

    await writeFile(lockfile, 'lockfileVersion: 9');
    for (const edit of [
      () => writeFile(lockfile, 'lockfileVersion: 10'),
      () => writeFile(test, 'export const example = 1;'),
      () => writeFile(test, 'export const example = 2;'),
      () => rename(test, renamed),
      () => rm(renamed),
      () => writeFile(policy, '{"version":1}'),
      () => writeFile(policy, '{"version":2}'),
      () => rm(policy),
    ]) {
      const record = await evidence();
      await saveGuardEvidence(checkout, record);
      expect(await readGuardMemory(checkout)).toEqual({
        decisions: [note],
        evidence: record,
        stale: false,
      });
      await edit();
      expect(await readGuardMemory(checkout)).toEqual({
        decisions: [note],
        evidence: null,
        stale: true,
      });
    }
  });

  it('ignores generated outputs and conventional credential files', async () => {
    const before = await guardRevision(checkout);
    for (const folder of ['dist', 'node_modules', '.srijika', 'test-results']) {
      await mkdir(join(checkout, folder));
      await writeFile(join(checkout, folder, 'data.json'), folder);
    }
    await writeFile(join(checkout, '.env.local'), 'EXAMPLE_PASSWORD=fixture');
    await writeFile(join(checkout, 'credentials.json'), '{"example":"fixture"}');
    await writeFile(join(checkout, 'run.log'), 'example');
    expect(await guardRevision(checkout)).toBe(before);
    await writeFile(join(checkout, '.env.example'), 'EXAMPLE_PASSWORD=');
    expect(await guardRevision(checkout)).not.toBe(before);
  });

  it('keeps only the declared evidence fields and rejects unsuitable decisions', async () => {
    for (const note of [
      'password: example-password',
      'Authorization: Bearer sample-token',
      'const value = { example: true };',
      'export const value=1;',
      'npm ERR! fixture failed',
      'First line\nSecond line',
      '2025-06-01T12:00:00Z INFO started',
    ]) {
      await expect(rememberGuardDecision(checkout, note)).rejects.toThrow('short Guard decision');
    }
    expect(await readdir(state)).toEqual([]);
    const supplied = { ...(await evidence()), stdout: 'Log content', source: 'Private excerpt' };
    await saveGuardEvidence(checkout, supplied);
    const file = join(await memoryFolder(), 'evidence.json');
    const persisted = await readFile(file, 'utf8');
    expect(persisted).not.toMatch(/stdout|Log content|Private excerpt/);
    await writeFile(file, '{truncated');
    expect(await readGuardMemory(checkout)).toEqual({ decisions: [], evidence: null, stale: true });
  });

  it('refuses a state directory inside the checkout', async () => {
    vi.stubEnv('XDG_STATE_HOME', checkout);
    await expect(saveGuardEvidence(checkout, await evidence())).rejects.toThrow('outside');
    expect(await readdir(checkout)).toEqual(['package.json']);
  });

  it.skipIf(process.platform === 'win32')(
    'refuses unsafe links and refuses shared state',
    async () => {
      const record = await evidence();
      await saveGuardEvidence(checkout, record);
      await rememberGuardDecision(checkout, 'Keep verification local.');
      const folder = await memoryFolder();
      await chmod(folder, 0o755);
      await expect(readGuardMemory(checkout)).rejects.toThrow('private permissions');
      await chmod(folder, 0o700);

      const outside = join(fixture, 'outside');
      const input = join(checkout, 'input.txt');
      await writeFile(outside, 'outside');
      await symlink(outside, input);
      await expect(guardRevision(checkout)).rejects.toThrow('Could not determine');
      expect(await readGuardMemory(checkout)).toEqual({
        decisions: ['Keep verification local.'],
        evidence: null,
        stale: true,
      });
      await rm(input);
      await link(outside, input);
      await expect(guardRevision(checkout)).rejects.toThrow('Could not determine');
      await rm(input);

      const unsafe = join(checkout, 'untrusted:path.txt');
      await writeFile(unsafe, 'outside');
      await expect(guardRevision(checkout)).rejects.toThrow('Could not determine');
      await rm(unsafe);

      const file = join(folder, 'evidence.json');
      await rm(file);
      await symlink(outside, file);
      await expect(readGuardMemory(checkout)).rejects.toThrow('symbolic link');
      await expect(saveGuardEvidence(checkout, record)).rejects.toThrow('symbolic link');
      expect(await readFile(outside, 'utf8')).toBe('outside');
    },
  );
});
