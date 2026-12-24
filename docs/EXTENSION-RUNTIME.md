# Reviewed extension execution

Discovery reads declarations only. A workspace cannot activate an extension, select trust on the host's behalf or grant capabilities. To execute an approved provider, use the separate runtime entry in the CLI package. No ordinary CLI command needs to load an extension.

## Preview and approval

```ts
import { createExtensionRequest, type ExtensionManifest } from '@srijika/cli/extension';
import {
  extensionSupport,
  previewExtension,
  runExtension,
  type ExtensionExecution,
} from '@srijika/cli/extension-runtime';

async function inspect(
  manifest: ExtensionManifest,
  bytes: Uint8Array,
  revision: string,
  approval: string | undefined,
  authorize: ExtensionExecution['authorize'],
  signal: AbortSignal,
) {
  const preview = previewExtension(manifest, bytes, 'wasm');
  if (approval !== preview.digest) return preview;
  const support = await extensionSupport();
  if (!support.supported) return support;
  const request = createExtensionRequest(manifest, {
    id: 'inspect-1',
    project: { id: 'menu', revision },
    capability: 'inspect',
    limits: { memoryBytes: 2147483648, timeoutMs: 3000, resultBytes: 4096 },
    input: { name: 'amount' },
  });
  return runExtension(preview, bytes, request, { approval, authorize, signal });
}
```

The caller supplies reviewed local bytes, a protocol 1 manifest and a current project revision. Show the manifest, requested permissions, mode, byte count and digest to the reviewer. A trusted host retains the approved digest independently of the project. It binds the mode, manifest and exact module bytes. Changing any of them requires new approval. Read the manifest's capability list as a request, never as a grant.

The runtime accepts absent permissions or `read` for inspecting supplied request data. It rejects write, process and network permissions. The host chooses the smallest safe input and checks its own disclosure rules. Never put credentials in the request. No directory, credential resolver or session object crosses the boundary.

Use a repeatable, side-effect-free `authorize(preview, request)` check for the current project, task, revision and capability. For example, a scoped work session can call `boundary.check` on the actual operation and file scope and return its `allowed` value. Authorization must succeed before launch and again before accepting a result. Abort the supplied signal when permission is revoked to interrupt an active provider immediately. Remove the approved digest to disallow future launches. If the host performs any resulting action, separately authorize and verify it at the point of use. A successful response is evidence supplied by a provider.

## Supported isolation

| Host                                                                                                           | Execution                                      |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Linux x86-64 with the required system tools, namespaces and compatible standalone runtime                      | Fresh isolated child for each approved request |
| Missing or incompatible launcher, blocked user namespaces, unavailable shared libraries or unsupported runtime | Declined                                       |
| macOS, Windows and other architectures                                                                         | Declined                                       |

The Linux launcher requires root-owned, non-set-ID `/usr/bin/prlimit` and `/usr/bin/bwrap`, a compatible x86-64 GNU runtime layout and the current standalone Node executable. The tested host used Node 24 and bubblewrap 0.11.1. Run `extensionSupport()` to probe the actual installation. An installed binary alone is insufficient. Each activation performs its own startup handshake before sending provider content.

The launcher creates private user, process, IPC, network, host name and mount namespaces, disables nested user namespaces, drops capabilities and clears the inherited environment. Only the runtime executable and its required runtime libraries are mounted read-only. There is no project or home mount. Child process, filesystem, worker and native add-on permissions are disabled in the runtime. The host does not load provider code or use a shell. A failed launch has no unrestricted fallback.

- Use `wasm` for pure modules without imports. Module compilation and instantiation both happen in the isolated child. No system interface, filesystem or networking functions are provided. Reject unsupported imports even for otherwise approved modules.
- Reserve `trusted-js` for explicitly reviewed single-file UTF-8 ES modules with a default function taking the request. It may return a response or a promise. Keep it self-contained. The JavaScript runtime's permission mechanism is additional protection. Never select this mode to run untrusted JavaScript.
- The boundary relies on a trusted host, kernel, launcher and runtime. There is no claim of protection against compromised infrastructure, kernel vulnerabilities, side channels or information deliberately included in request data. Do not execute opaque native binaries. Keep unsupported work disabled.

## Wire format and limits

The [TypeScript fixture](../tests/helpers/pure-extension.ts) constructs a complete no-import WebAssembly module. Export a linear memory named `memory` and a function `run(length: i32) -> i32`. The child writes one UTF-8 JSON request line starting at offset zero. Allocate enough initial memory for the line. Read the request before overwriting it. Write the response JSON at offset zero and return its byte length. The fixture reserves the region beginning at 32768 for its constant reply and only supports smaller request frames. It also checks the memory growth limit.

Both modes may return a protocol response such as `{"status":"ok","output":{"checked":true}}`. The child supplies the request identity when all identity fields are absent. For a full result the host checks every identity field, including the exact revision. Additional stdout text is invalid. Child stderr is discarded.

| Limit                      | Enforcement                                                                     |
| -------------------------- | ------------------------------------------------------------------------------- |
| Module and encoded request | 1 MiB each                                                                      |
| Encoded result             | Protocol limit of 256 bytes through 1 MiB, checked in child and host            |
| Address space              | Hard Linux limit equal to the request, supported range 1536 MiB through 4 GiB   |
| Runtime memory             | 64 MiB old-generation heap setting and 256 pages per WebAssembly memory         |
| Time                       | Request deadline, up to 60 seconds, plus a hard CPU limit rounded up to seconds |
| Other resources            | 64 descriptors, no core dumps or regular file growth                            |

The address space includes runtime reservations. On the measured system, startup alone reserved over 1 GiB of virtual space. The protocol default of 512 MiB is declined for this runner. Select a supported budget explicitly. Resident memory use is measured separately. The timeout includes asynchronous authorization. Trusted callbacks must yield and settle promptly.

## Failure reporting and measurement

Catch `ExtensionExecutionError` and check `reason`. A trap, malformed frame, expired permission, oversize response, timeout or cancellation discards that invocation. A later launch starts independently. `extensionAudit()` returns copies of the latest 128 in-process outcomes. The optional `audit` subscriber receives the same timestamp, digest, outcome, elapsed milliseconds and available child peak KiB. Persist events only through approved host storage. The audit excludes request contents, raw output and provider error text.

Run `SRIJIKA_EXTENSION_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/extension-runtime.unit.test.ts`. The offline suite exercises unsupported environments or, where isolation is available, read-only inspection, unavailable imports, file and process denials, network isolation, cancellation, revocation, invalid responses, memory growth, traps and recovery. A local Linux run measured 0.17 ms per preview and denied authorization over 100 checks, 60.4 ms for a complete pure inspection, 46668 KiB peak child resident memory and 4.6 ms from abort to closure. A separate five-run check of the built SDK averaged 43.0 ms per isolation probe and 43.2 ms per full fixture call. Launch and scheduling noise dominate this tiny fixture.
