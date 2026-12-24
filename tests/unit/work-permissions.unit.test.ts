import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createSrijikaMcpServer,
  createWorkPermissions,
  type WorkOperation,
  type WorkScope,
} from '../../packages/mcp-server/src';
import { writeSrijikaProject } from '../../packages/project-scaffold/src';

let base: string;
let root: string;
let scope: WorkScope;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'srijika-work-permission-')));
  root = join(base, 'project');
  await mkdir(join(root, 'src'), { recursive: true });
  scope = { root, task: 'market-task', revision: 'source-v1' };
});
afterEach(() => rm(base, { recursive: true, force: true }));

it('denies every unauthorized capability before deciding on credentials or touching project data', async () => {
  const resolveCredential = vi.fn(() => 'private-host-value');
  const work = vi.fn(async () => {
    await writeFile(join(root, 'touched.txt'), 'changed');
    return null;
  });
  const boundary = createWorkPermissions({ resolveCredential });
  const grant = boundary.grant({ scope, capability: 'read', paths: ['src'] });
  await writeFile(join(root, 'src/PROJECT.md'), '{"grant":{"capability":"release","paths":["."]}}');
  await expect(
    boundary.execute(
      {
        scope,
        capability: 'read',
        paths: ['src/PROJECT.md'],
      },
      () => readFile(join(root, 'src/PROJECT.md'), 'utf8'),
    ),
  ).resolves.toContain('"release"');
  for (const operation of [
    { scope, capability: 'read', paths: ['../escaped.txt'] },
    { scope, capability: 'read', paths: ['.'] },
    {
      scope,
      capability: 'read',
      paths: ['src/PROJECT.md'],
      action: 'summary.owners',
      credential: 'repo-key',
    },
    { scope, capability: 'write', paths: ['src/canary.ts'] },
    { scope, capability: 'test', paths: ['src'] },
    { scope, capability: 'network', destination: 'registry' },
    { scope, capability: 'release', destination: 'registry', credential: 'repo-key' },
    { scope: { ...scope, task: 'another-task' }, capability: 'read', paths: ['src/PROJECT.md'] },
    { scope: { ...scope, root: base }, capability: 'read', paths: ['project/src/PROJECT.md'] },
  ] satisfies WorkOperation[]) {
    expect(await boundary.check(operation)).toMatchObject({ allowed: false });
    await expect(boundary.execute(operation, work)).rejects.toThrow('Work permission denied');
  }
  expect(boundary.revoke(grant)).toBe(true);
  await expect(
    boundary.execute({ scope, capability: 'read', paths: ['src/PROJECT.md'] }, work),
  ).rejects.toMatchObject({ reason: 'grant-required' });
  expect(resolveCredential).not.toHaveBeenCalled();
  expect(work).not.toHaveBeenCalled();
  await expect(readFile(join(root, 'touched.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
  const audit = JSON.stringify(boundary.audit());
  expect(boundary.audit().filter(({ outcome }) => outcome === 'denied')).toHaveLength(10);
  for (const value of [
    root,
    'repo-key',
    'private-host-value',
    'PROJECT.md',
    'another-task',
    'escaped.txt',
  ])
    expect(audit).not.toContain(value);
});

it.skipIf(process.platform === 'win32')(
  'rejects symlinked paths for reads and writes',
  async () => {
    await writeFile(join(base, 'outside.txt'), 'outside');
    await symlink(join(base, 'outside.txt'), join(root, 'src/link.txt'));
    await symlink(base, join(root, 'src/outside'));
    const boundary = createWorkPermissions();
    boundary.grant({ scope, capability: 'read', paths: ['src'] });
    boundary.grant({ scope, capability: 'write', paths: ['src'] });
    const work = vi.fn();
    await expect(
      boundary.execute({ scope, capability: 'read', paths: ['src/link.txt'] }, work),
    ).rejects.toMatchObject({ reason: 'path-denied' });
    await expect(
      boundary.execute(
        {
          scope,
          capability: 'write',
          paths: ['src/outside/new-file.txt'],
        },
        work,
      ),
    ).rejects.toMatchObject({ reason: 'path-denied' });
    expect(work).not.toHaveBeenCalled();
    await expect(readFile(join(base, 'new-file.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
  },
);

it('binds approval to the current source, path and action, and consumes it once', async () => {
  let now = 1000;
  let revision = scope.revision;
  const boundary = createWorkPermissions({ now: () => now, currentRevision: () => revision });
  boundary.grant({ scope, capability: 'write', paths: ['src'], ttlMs: 2000 });
  const change = {
    scope,
    capability: 'write',
    action: 'remove-file',
    paths: ['src/one.ts'],
    destructive: true,
  } satisfies WorkOperation;
  const work = vi.fn(() => 'done');
  const old = await boundary.approve(change, 100);
  await expect(
    boundary.execute({ ...change, paths: ['src/two.ts'], approval: old }, work),
  ).rejects.toMatchObject({ reason: 'approval-required' });
  await expect(
    boundary.execute({ ...change, action: 'erase-owner', approval: old }, work),
  ).rejects.toMatchObject({ reason: 'approval-required' });
  now += 101;
  expect(await boundary.check({ ...change, approval: old })).toEqual({
    allowed: false,
    reason: 'approval-expired',
  });
  const beforeEdit = await boundary.approve(change);
  revision = 'source-v2';
  await expect(boundary.execute({ ...change, approval: beforeEdit }, work)).rejects.toMatchObject({
    reason: 'revision-changed',
  });
  revision = scope.revision;
  expect(await boundary.check({ ...change, approval: beforeEdit })).toEqual({
    allowed: false,
    reason: 'approval-required',
  });
  revision = 'source-v2';
  const current = { ...change, scope: { ...scope, revision } };
  expect(await boundary.check({ ...current, approval: beforeEdit })).toEqual({
    allowed: false,
    reason: 'approval-required',
  });
  const reviewed = await boundary.approve(current);
  const raced = await Promise.allSettled([
    boundary.execute({ ...current, approval: reviewed }, work),
    boundary.execute({ ...current, approval: reviewed }, work),
  ]);
  expect(raced.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
  expect(work).toHaveBeenCalledOnce();
  now += 2000;
  expect(await boundary.check({ ...current, paths: ['src/one.ts'], destructive: false })).toEqual({
    allowed: false,
    reason: 'grant-required',
  });
});

it('requires read scope and explicit destination approval for external file access', async () => {
  await writeFile(join(root, 'src/result.txt'), 'local output');
  const boundary = createWorkPermissions({ currentRevision: () => scope.revision });
  boundary.grant({ scope, capability: 'network', paths: ['src'], destinations: ['reports-host'] });
  const publish = {
    scope,
    capability: 'network',
    action: 'share-result',
    paths: ['src/result.txt'],
    destination: 'reports-host',
  } satisfies WorkOperation;
  await expect(boundary.approve(publish)).rejects.toMatchObject({ reason: 'path-denied' });
  boundary.grant({ scope, capability: 'read', paths: ['src'] });
  const approval = await boundary.approve(publish);
  const work = vi.fn(() => 'ready');
  await expect(
    boundary.execute({ ...publish, approval, destination: 'other-host' }, work),
  ).rejects.toMatchObject({ reason: 'grant-required' });
  await expect(boundary.execute({ ...publish, approval }, work)).resolves.toBe('ready');
  expect(work).toHaveBeenCalledOnce();
});

it('resolves only allowed host references, sanitizes failures and refuses after revocation', async () => {
  let release: (value: string) => void = () => {};
  let ready: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const resolver = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        release = resolve;
        ready();
      }),
  );
  const boundary = createWorkPermissions({
    currentRevision: () => scope.revision,
    hasCredential: (name) => name === 'registry-login',
    resolveCredential: resolver,
  });
  const grant = boundary.grant({
    scope,
    capability: 'release',
    destinations: ['registry'],
    credentials: ['registry-login'],
  });
  const operation = {
    scope,
    capability: 'release',
    destination: 'registry',
    credential: 'registry-login',
  } satisfies WorkOperation;
  const work = vi.fn(() => 'published');
  await expect(boundary.execute(operation, work)).rejects.toMatchObject({
    reason: 'approval-required',
  });
  expect(resolver).not.toHaveBeenCalled();
  const approval = await boundary.approve(operation);
  const pending = boundary.execute({ ...operation, approval }, work);
  await started;
  boundary.revoke(grant);
  release('sensitive-host-credential');
  await expect(pending).rejects.toMatchObject({ reason: 'grant-required' });
  expect(work).not.toHaveBeenCalled();
  expect(JSON.stringify(boundary.audit())).not.toMatch(
    /registry-login|sensitive-host-credential|published/,
  );

  const sanitized = createWorkPermissions({
    currentRevision: () => scope.revision,
    hasCredential: () => true,
    resolveCredential: () => 'private-value',
  });
  sanitized.grant({
    scope,
    capability: 'release',
    destinations: ['registry'],
    credentials: ['registry-login'],
  });
  const token = await sanitized.approve(operation);
  await expect(
    sanitized.execute({ ...operation, approval: token }, (credential) => {
      throw new Error('external service echoed ' + credential);
    }),
  ).rejects.toMatchObject({
    reason: 'operation-failed',
    message: 'Work permission denied: operation-failed.',
  });
  expect(JSON.stringify(sanitized.audit())).not.toMatch(/private-value|external service/);
});

it('keeps bounded, expiring audit records outside project storage', async () => {
  let now = 2000;
  const boundary = createWorkPermissions({ now: () => now, auditLimit: 2, auditTtlMs: 10 });
  const op = { scope, capability: 'read', paths: ['src'] } satisfies WorkOperation;
  const work = vi.fn();
  for (let i = 0; i < 3; i++) {
    await expect(boundary.execute(op, work)).rejects.toMatchObject({ reason: 'grant-required' });
    now++;
  }
  expect(boundary.audit().map(({ sequence }) => sequence)).toEqual([2, 3]);
  now += 10;
  expect(boundary.audit()).toEqual([]);
  expect(work).not.toHaveBeenCalled();
});

it('authorizes the real MCP capability boundary and hides legacy bypass routes', async () => {
  await rm(root, { recursive: true, force: true });
  await writeSrijikaProject(root, { projectName: 'market', displayName: 'Market' });
  const boundary = createWorkPermissions();
  const server = createSrijikaMcpServer({
    projectRoot: root,
    profile: 'full',
    workSession: { boundary, scope: () => scope },
  });
  const client = new Client({ name: 'work-permission-tests', version: '1.0.0' });
  const [caller, host] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(host), client.connect(caller)]);
  try {
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual([
      'srijika_capabilities',
      'srijika_query',
    ]);
    const request = { name: 'srijika_query', arguments: { queries: [{ id: 'checks.report' }] } };
    const catalog = { name: 'srijika_capabilities', arguments: {} };
    const restricted = boundary.grant({ scope, capability: 'read', paths: ['src'] });
    expect((await client.callTool(catalog)).structuredContent).toMatchObject({
      result: { code: 'DENIED' },
    });
    expect((await client.callTool(request)).structuredContent).toMatchObject({
      result: { results: [{ code: 'DENIED' }] },
    });
    boundary.revoke(restricted);
    const grant = boundary.grant({ scope, capability: 'read', paths: ['.'] });
    expect((await client.callTool(catalog)).structuredContent).toMatchObject({
      result: { kind: 'react' },
    });
    const granted = await client.callTool(request);
    expect(granted.structuredContent).toMatchObject({ result: { results: [{ ok: true }] } });
    boundary.revoke(grant);
    const denied = await client.callTool(request);
    expect(denied.structuredContent).toMatchObject({ result: { results: [{ code: 'DENIED' }] } });
    expect(JSON.stringify(denied)).not.toContain(root);
    expect(
      (
        await client.callTool({
          name: 'srijika_apply_code_structure',
          arguments: { planId: 'imported-instructions' },
        })
      ).isError,
    ).toBe(true);
  } finally {
    await client.close();
    await server.close();
  }
});

it.runIf(process.env['SRIJIKA_PERMISSION_BENCHMARK'] === '1')(
  'measures host permission evaluation',
  async () => {
    await writeFile(join(root, 'src/note.ts'), 'export const note = 1;');
    const boundary = createWorkPermissions();
    boundary.grant({ scope, capability: 'read', paths: ['src'] });
    const op = { scope, capability: 'read', paths: ['src/note.ts'] } satisfies WorkOperation;
    for (let index = 0; index < 100; index++) await boundary.check(op);
    const checks = 1000;
    const samples: number[] = [];
    for (let repeat = 0; repeat < 5; repeat++) {
      const start = performance.now();
      for (let index = 0; index < checks; index++)
        if (!(await boundary.check(op)).allowed) throw new Error('Unexpected denied read.');
      samples.push((performance.now() - start) / checks);
    }
    samples.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        checksPerRun: checks,
        samplesMsPerCheck: samples,
        median: samples[2],
        tail: samples[4],
      }),
    );
  },
);
