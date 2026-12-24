import { createWorkPermissions } from '../../packages/developer-engine/src/work-permissions';
import { it, expect, vi } from 'vitest';
import {
  createExtensionRequest,
  type ExtensionManifest,
  type ExtensionLimits,
} from '../../packages/developer-engine/src/extension';
import {
  extensionAudit,
  extensionSupport,
  previewExtension,
  runExtension,
  type ExtensionExecution,
  type ExtensionMode,
} from '../../packages/developer-engine/src/extension-runtime';
import { inspectionFixture } from '../helpers/pure-extension';

const support = await extensionSupport();
const project = { id: 'menu', revision: 'f'.repeat(64) };
const manifest: ExtensionManifest = {
  protocol: 1,
  id: 'review',
  version: '1.0.0',
  capabilities: ['inspect'],
  permissions: ['read'],
};
const limits = { memoryBytes: 2 * 1024 ** 3, timeoutMs: 3000, resultBytes: 1024 };
const request = createExtensionRequest(manifest, {
  id: 'entry',
  capability: 'inspect',
  project,
  limits,
  input: { name: 'amount' },
});
const wasm = inspectionFixture();
const trusted = Buffer.from(
  'export default request=>({status:"ok",output:{name:request.input.name}})',
);
const infinite = Buffer.from(
  '0061736d0100000001060160017f017f03020100050401010101071002066d656d6f727902000372756e00000a0b01090003400c000b41000b',
  'hex',
);
function run(
  bytes: Uint8Array,
  mode: ExtensionMode = 'wasm',
  changes: Partial<ExtensionExecution> = {},
  caps: Partial<ExtensionLimits> = {},
) {
  const preview = previewExtension(manifest, bytes, mode);
  return runExtension(
    preview,
    bytes,
    { ...request, limits: { ...limits, ...caps } },
    { approval: preview.digest, authorize: () => true, ...changes },
  );
}

it('separates inert preview from exact approval and defaults to denial without authorization', async () => {
  const original = previewExtension(manifest, wasm, 'wasm');
  expect(original.access).toBe('request-only');
  expect(previewExtension(manifest, wasm, 'trusted-js').digest).not.toBe(original.digest);
  const permit = vi.fn(() => true);
  await expect(
    runExtension(original, trusted, request, { approval: original.digest, authorize: permit }),
  ).rejects.toMatchObject({ reason: 'approval' });
  await expect(
    run(wasm, 'wasm', { approval: 'unreviewed', authorize: permit }),
  ).rejects.toMatchObject({ reason: 'approval' });
  expect(permit).not.toHaveBeenCalled();
  await expect(run(wasm, 'wasm', { authorize: () => false })).rejects.toMatchObject({
    reason: 'permission',
  });
  for (const permission of ['network', 'process', 'write'] as const) {
    const denied = previewExtension({ ...manifest, permissions: [permission] }, wasm, 'wasm');
    await expect(
      runExtension(denied, wasm, request, { approval: denied.digest, authorize: permit }),
    ).rejects.toMatchObject({ reason: 'permission' });
  }
  await expect(
    runExtension(
      original,
      wasm,
      { ...request, capability: 'build' },
      { approval: original.digest, authorize: permit },
    ),
  ).rejects.toMatchObject({ reason: 'permission' });
  expect(permit).not.toHaveBeenCalled();
  await expect(
    run(wasm, 'wasm', { authorize: () => new Promise(() => {}) }, { timeoutMs: 15 }),
  ).rejects.toMatchObject({ reason: 'timeout' });
  expect(JSON.stringify(extensionAudit())).not.toContain('amount');
});

it('fails closed where isolation or the hard address space limit cannot be established', async () => {
  if (!support.supported) {
    await expect(run(wasm)).rejects.toMatchObject({ reason: 'unsupported' });
    await expect(run(trusted, 'trusted-js')).rejects.toMatchObject({ reason: 'unsupported' });
  } else {
    await expect(run(wasm, 'wasm', {}, { memoryBytes: 64 * 1024 ** 2 })).rejects.toMatchObject({
      reason: 'memory',
    });
  }
});

it.runIf(support.supported)(
  'runs pure bounded inspection and explicitly trusted JavaScript in fresh isolated processes',
  async () => {
    const audit = vi.fn();
    const result = await run(wasm, 'wasm', { audit });
    expect(result).toEqual({
      protocol: 1,
      id: request.id,
      extension: manifest.id,
      revision: project.revision,
      status: 'ok',
      output: { checked: true },
    });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(extensionAudit().at(-1)?.peakKiB).toBeGreaterThan(0);
    await expect(run(trusted, 'trusted-js')).resolves.toMatchObject({ output: { name: 'amount' } });
    const id = 'SRIJIKA_PRIVATE_RUNTIME_TEST';
    vi.stubEnv(id, 'not-for-provider');
    try {
      const denied = Buffer.from(`import {readFileSync} from 'node:fs';
    import {networkInterfaces} from 'node:os';
    import {spawnSync} from 'node:child_process';
    export default ()=>{
     let read=false,processDenied=false;
     try{readFileSync('/runtime')}catch(e){read=e.code==='ERR_ACCESS_DENIED'}
     try{spawnSync('/runtime',['--version'])}catch(e){processDenied=e.code==='ERR_ACCESS_DENIED'}
     return {status:'ok',output:{read,processDenied,privateValue:Object.hasOwn(process.env,'${id}'),external:Object.keys(networkInterfaces()).some(name=>name!=='lo')}};
    }`);
      await expect(run(denied, 'trusted-js')).resolves.toMatchObject({
        output: { read: true, processDenied: true, privateValue: false, external: false },
      });
    } finally {
      vi.unstubAllEnvs();
    }
    const imports = Buffer.from(
      '0061736d01000000010401600000020d0104686f737404726561640000',
      'hex',
    );
    await expect(run(imports)).rejects.toMatchObject({ reason: 'permission' });
  },
  15000,
);

it.runIf(support.supported)(
  'rejects revoked grants, stale responses, overly large frames, traps and runaway calls, then recovers',
  async () => {
    const scope = { root: process.cwd(), task: 'inspection', revision: project.revision };
    const boundary = createWorkPermissions({ currentRevision: () => project.revision });
    const grant = boundary.grant({ scope, capability: 'read', paths: ['.'] });
    let checks = 0;
    await expect(
      run(wasm, 'wasm', {
        authorize: async () => {
          if (++checks === 2) boundary.revoke(grant);
          return (await boundary.check({ scope, capability: 'read', paths: ['.'] })).allowed;
        },
      }),
    ).rejects.toMatchObject({ reason: 'permission' });
    expect(checks).toBe(2);
    const old = Buffer.from(
      'export default r=>({protocol:1,id:r.id,extension:r.extension,revision:"old",status:"ok"})',
    );
    await expect(run(old, 'trusted-js')).rejects.toMatchObject({ reason: 'invalid-result' });
    const large = Buffer.from('export default ()=>({status:"ok",output:"x".repeat(5000)})');
    await expect(run(large, 'trusted-js')).rejects.toMatchObject({ reason: 'result-limit' });
    const trap = Buffer.from(
      '0061736d0100000001060160017f017f03020100050401010101071002066d656d6f727902000372756e00000a05010300000b',
      'hex',
    );
    await expect(run(trap)).rejects.toMatchObject({ reason: 'crash' });
    await expect(run(infinite, 'wasm', {}, { timeoutMs: 160 })).rejects.toMatchObject({
      reason: 'timeout',
    });
    await expect(run(wasm)).resolves.toMatchObject({ status: 'ok' });
  },
  20000,
);

it.runIf(support.supported)(
  'measures startup, peak resident memory, cancellation delay and host checks',
  async () => {
    const before = performance.now();
    for (let i = 0; i < 100; i++) {
      previewExtension(manifest, wasm, 'wasm');
      await run(wasm, 'wasm', { authorize: () => false }).catch(() => undefined);
    }
    const admissionMs = (performance.now() - before) / 100;
    const probe = performance.now();
    expect((await extensionSupport()).supported).toBe(true);
    const bootMs = performance.now() - probe;
    const start = performance.now();
    await run(wasm);
    const totalMs = performance.now() - start;
    const peakKiB = extensionAudit().at(-1)?.peakKiB;
    const controller = new AbortController();
    let stopped = 0;
    const timer = setTimeout(() => {
      stopped = performance.now();
      controller.abort();
    }, 120);
    try {
      await expect(run(infinite, 'wasm', { signal: controller.signal })).rejects.toMatchObject({
        reason: 'cancelled',
      });
    } finally {
      clearTimeout(timer);
    }
    const cancelMs = performance.now() - stopped;
    expect(extensionAudit().at(-1)?.outcome).toBe('cancelled');
    if (process.env['SRIJIKA_EXTENSION_BENCHMARK'])
      console.info({ admissionMs, bootMs, totalMs, peakKiB, cancelMs });
  },
  15000,
);
