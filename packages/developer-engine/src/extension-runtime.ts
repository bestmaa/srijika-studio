import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import {
  encodeExtensionRequest,
  parseExtensionManifest,
  parseExtensionRequest,
  parseExtensionResult,
  type ExtensionManifest,
  type ExtensionRequest,
  type ExtensionResult,
} from './extension.js';

export type ExtensionMode = 'wasm' | 'trusted-js';
export interface ExtensionPreview {
  mode: ExtensionMode;
  manifest: ExtensionManifest;
  digest: string;
  bytes: number;
  access: 'request-only';
}
export type ExtensionFailure =
  | 'unsupported'
  | 'invalid'
  | 'permission'
  | 'approval'
  | 'memory'
  | 'timeout'
  | 'cancelled'
  | 'crash'
  | 'result-limit'
  | 'invalid-result';
export class ExtensionExecutionError extends Error {
  readonly reason: ExtensionFailure;
  constructor(reason: ExtensionFailure) {
    super('Extension execution refused or interrupted: ' + reason + '.');
    this.name = 'ExtensionExecutionError';
    this.reason = reason;
  }
}
export interface ExtensionAudit {
  at: number;
  digest: string;
  outcome: ExtensionFailure | 'ok' | 'failed' | 'unsupported-result';
  elapsedMs: number;
  peakKiB?: number;
}
export interface ExtensionExecution {
  approval: string;
  authorize: (preview: ExtensionPreview, request: ExtensionRequest) => boolean | Promise<boolean>;
  signal?: AbortSignal;
  audit?: (event: ExtensionAudit) => void;
}
const failure = (reason: ExtensionFailure) => new ExtensionExecutionError(reason);
const log: ExtensionAudit[] = [];
export function extensionAudit(): readonly ExtensionAudit[] {
  return log.map((row) => ({ ...row }));
}

export function previewExtension(
  manifest: ExtensionManifest,
  module: Uint8Array,
  mode: ExtensionMode,
): ExtensionPreview {
  if (
    !(module instanceof Uint8Array) ||
    module.byteLength === 0 ||
    module.byteLength > 1024 * 1024 ||
    !['trusted-js', 'wasm'].includes(mode)
  )
    throw failure('invalid');
  const provider = parseExtensionManifest(manifest);
  const digest = createHash('sha256')
    .update(JSON.stringify(['provider-v1', mode, provider]))
    .update(module)
    .digest('hex');
  return { manifest: provider, mode, bytes: module.byteLength, digest, access: 'request-only' };
}

// Fixed bootstrap. No project paths, settings or provider content are interpolated.
const bootstrap = String.raw`
if(process.cwd()!=='/' || !process.permission ||
 ['fs.read','fs.write','child','worker','addons','wasi'].some(p=>process.permission.has(p)) ||
 Object.keys(process.env).some(k=>k!=='PWD'))process.exit(70);
process.stdout.write('ready\n');
(async()=>{
 const frames=[];
 for await(const chunk of process.stdin)frames.push(chunk);
 const packet=JSON.parse(Buffer.concat(frames).toString('utf8'));
 if(packet.probe)return;
 const request=JSON.parse(packet.text);
 const identity={protocol:1,id:request.id,extension:request.extension,revision:request.project.revision};
 const limit=request.limits.resultBytes;
 let reply;
 if(packet.mode==='wasm'){
    const module=new WebAssembly.Module(Buffer.from(packet.source,'base64'));
    if(WebAssembly.Module.imports(module).length)process.exit(71);
    const {memory,run}=new WebAssembly.Instance(module,{}).exports;
    if(!(memory instanceof WebAssembly.Memory)||typeof run!=='function')process.exit(72);
    const bytes=Buffer.from(packet.text);
    new Uint8Array(memory.buffer).set(bytes);
    const size=run(bytes.length);
    if(!Number.isSafeInteger(size)||size<1||size>limit)process.exit(73);
    const result=new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(memory.buffer,0,size));
    reply=JSON.parse(result);
 }else if(packet.mode==='trusted-js'){
    const handler=(await import('data:text/javascript;base64,'+packet.source)).default;
    reply=await handler(request);
 }else process.exit(71);
 if(!reply||typeof reply!=='object'||Array.isArray(reply))process.exit(72);
 if(!['protocol','id','extension','revision'].some(key=>Object.hasOwn(reply,key)))reply={...reply,...identity};
 const line=JSON.stringify(reply)+'\n';
 if(Buffer.byteLength(line)>limit)process.exit(73);
 process.stdout.write(String(process.resourceUsage().maxRSS)+'\n'+line);
})().catch(()=>process.exit(72));
`;
const minimum = 1536 * 1024 * 1024;
const prlimit = '/usr/bin/prlimit';
const bwrap = '/usr/bin/bwrap';
function launch(memory: number, timeout: number) {
  if (process.platform !== 'linux' || process.arch !== 'x64') throw failure('unsupported');
  if (memory < minimum) throw failure('memory');
  for (const bin of [prlimit, bwrap]) {
    const st = lstatSync(bin);
    if (!st.isFile() || st.uid !== 0 || (st.mode & 0o6022) !== 0) throw failure('unsupported');
  }
  const cpu = Math.max(1, Math.ceil(timeout / 1000));
  const libraries = [
    'libdl.so.2',
    'libstdc++.so.6',
    'libm.so.6',
    'libgcc_s.so.1',
    'libpthread.so.0',
    'libc.so.6',
  ];
  return spawn(
    prlimit,
    [
      '--as=' + memory + ':' + memory,
      '--cpu=' + cpu + ':' + cpu,
      '--core=0:0',
      '--nofile=64:64',
      '--fsize=0:0',
      '--',
      bwrap,
      '--unshare-user',
      '--disable-userns',
      '--unshare-pid',
      '--unshare-ipc',
      '--unshare-net',
      '--unshare-uts',
      '--new-session',
      '--die-with-parent',
      '--cap-drop',
      'ALL',
      '--clearenv',
      '--ro-bind',
      process.execPath,
      '/runtime',
      ...libraries.flatMap((name) => [
        '--ro-bind',
        '/usr/lib/x86_64-linux-gnu/' + name,
        '/lib/x86_64-linux-gnu/' + name,
      ]),
      '--ro-bind',
      '/lib64/ld-linux-x86-64.so.2',
      '/lib64/ld-linux-x86-64.so.2',
      '--remount-ro',
      '/',
      '--',
      '/runtime',
      '--permission',
      '--disable-wasm-trap-handler',
      '--v8-pool-size=1',
      '--max-old-space-size=64',
      '--wasm-max-mem-pages=256',
      '-e',
      bootstrap,
    ],
    { env: {}, cwd: '/', stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true },
  );
}

interface Frame {
  line: string;
  peakKiB: number;
}
interface Packet {
  mode: ExtensionMode;
  source: string;
  text: string;
}
function exchange(
  packet: Packet | null,
  request: ExtensionRequest | null,
  signal: AbortSignal,
): Promise<Frame> {
  const { memoryBytes, timeoutMs, resultBytes } = request?.limits ?? {
    memoryBytes: 2 * 1024 ** 3,
    timeoutMs: 3000,
    resultBytes: 256,
  };
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(failure('cancelled'));
    let child: ReturnType<typeof launch>;
    try {
      child = launch(memoryBytes, timeoutMs);
    } catch (error) {
      return reject(error instanceof ExtensionExecutionError ? error : failure('unsupported'));
    }
    let ready = false,
      reason: ExtensionFailure | undefined,
      size = 0;
    const parts: Buffer[] = [];
    function stop(code: ExtensionFailure) {
      if (reason) return;
      reason = code;
      child.kill('SIGKILL');
    }
    const cancel = () => stop('cancelled');
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    signal.addEventListener('abort', cancel, { once: true });
    child.on('error', () => stop('unsupported'));
    child.stdin.on('error', () => stop('crash'));
    child.stdout.on('error', () => stop('crash'));
    child.stdout.on('data', (chunk: Buffer) => {
      if (reason) return;
      size += chunk.length;
      if (size > resultBytes + 32) return stop('result-limit');
      parts.push(chunk);
      if (!ready && size >= 6) {
        if (!Buffer.concat(parts).equals(Buffer.from('ready\n'))) return stop('unsupported');
        ready = true;
        child.stdin.end(JSON.stringify(packet ?? { probe: true }));
      }
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      if (reason) return reject(failure(reason));
      if (!ready) return reject(failure('unsupported'));
      if (code !== 0)
        return reject(failure(code === 71 ? 'permission' : code === 73 ? 'result-limit' : 'crash'));
      if (!packet) return resolve({ line: '', peakKiB: 0 });
      try {
        const output = new TextDecoder('utf-8', { fatal: true }).decode(
          Buffer.concat(parts).subarray(6),
        );
        const split = output.indexOf('\n');
        const peakKiB = Number(output.slice(0, split));
        if (split < 1 || split > 12 || !Number.isSafeInteger(peakKiB) || peakKiB < 1)
          throw failure('invalid-result');
        resolve({ line: output.slice(split + 1), peakKiB });
      } catch {
        reject(failure('invalid-result'));
      }
    });
  });
}

export async function extensionSupport(): Promise<{ supported: boolean; reason?: string }> {
  try {
    await exchange(null, null, new AbortController().signal);
    return { supported: true };
  } catch {
    return {
      supported: false,
      reason: 'Linux x64 isolation or the constrained runtime is unavailable.',
    };
  }
}
export async function runExtension(
  preview: ExtensionPreview,
  module: Uint8Array,
  request: ExtensionRequest,
  options: ExtensionExecution,
): Promise<ExtensionResult> {
  const start = performance.now();
  const event: ExtensionAudit = { at: Date.now(), digest: '', outcome: 'invalid', elapsedMs: 0 };
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const signal = options.signal;
  const authorize = options.authorize;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    if (!(module instanceof Uint8Array) || module.byteLength > 1024 * 1024)
      throw failure('invalid');
    const content = Buffer.from(module);
    const current = previewExtension(preview.manifest, content, preview.mode);
    event.digest = current.digest;
    if (preview.digest !== current.digest || options.approval !== current.digest)
      throw failure('approval');
    const text = encodeExtensionRequest(request);
    const checked = parseExtensionRequest(text);
    if (
      checked.extension !== current.manifest.id ||
      !current.manifest.capabilities.includes(checked.capability) ||
      current.manifest.permissions?.some((p) => p !== 'read') ||
      typeof authorize !== 'function'
    )
      throw failure('permission');
    if (signal?.aborted) throw failure('cancelled');
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, checked.limits.timeoutMs);
    async function allowed() {
      if (controller.signal.aborted) throw failure('cancelled');
      const stopped = new Promise<false>((resolve) =>
        controller.signal.addEventListener('abort', () => resolve(false), { once: true }),
      );
      let ok: boolean;
      try {
        ok = await Promise.race([
          stopped,
          authorize(structuredClone(current), structuredClone(checked)),
        ]);
      } catch {
        throw failure('permission');
      }
      if (controller.signal.aborted) throw failure('cancelled');
      if (ok !== true) throw failure('permission');
    }
    await allowed();
    const result = await exchange(
      { mode: current.mode, source: content.toString('base64'), text },
      checked,
      controller.signal,
    );
    event.peakKiB = result.peakKiB;
    await allowed();
    let response: ExtensionResult;
    try {
      response = parseExtensionResult(result.line, checked);
    } catch {
      throw failure('invalid-result');
    }
    event.outcome = response.status === 'unsupported' ? 'unsupported-result' : response.status;
    return response;
  } catch (error) {
    const reason = timedOut
      ? 'timeout'
      : error instanceof ExtensionExecutionError
        ? error.reason
        : 'invalid';
    event.outcome = reason;
    throw failure(reason);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    event.elapsedMs = performance.now() - start;
    if (log.length >= 128) log.shift();
    log.push(event);
    try {
      options.audit?.({ ...event });
    } catch {
      /* Keep the local audit when a subscriber fails. */
    }
  }
}
