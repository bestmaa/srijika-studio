# Extension SDK v1

Use the standalone ESM exports `@srijika/cli/extension` and `@srijika/cli/extension-test` on Node 22.13 or later. Both include TypeScript declarations. The package advertises `extension-v1` in `srijikaCapabilities`. Check that the installed build exports both paths. An older package can still run ordinary project checks without this SDK.

Discovery works on static data supplied by a host. It does not search projects, load code or grant permissions. A project declaration alone cannot start a provider. Hosts must review the exact implementation, authorize its access, enforce isolation and resource limits and recheck the current project revision. Treat all results as proposals. Preserve built-in diagnostics and mandatory verification.

## Quickstart outside the workspace

Install a reviewed CLI tarball containing the SDK in a clean directory. The example creates a trusted local provider with no dependencies on project source or internal packages.

```sh
npm install --ignore-scripts --save-exact /absolute/path/to/cli.tgz
```

Save this as `provider.mjs`.

```js
import { defineExtension, serveExtension } from '@srijika/cli/extension';

const provider = defineExtension(
  { protocol: 1, id: 'sample', version: '1.4.0', capabilities: ['inspect'] },
  (request) => ({ status: 'ok', output: { project: request.project.id } }),
);
await serveExtension(provider);
```

Run the provider only after reviewing it. Save this test as `check.mjs` alongside it, then run `node check.mjs`. This direct process example trusts both files. It supplies no project files, tokens or network credentials.

```js
import { execFileSync } from 'node:child_process';
import { checkExtension } from '@srijika/cli/extension-test';

const manifest = { protocol: 1, id: 'sample', version: '1.4.0', capabilities: ['inspect'] };
const report = await checkExtension(
  manifest,
  (line) =>
    execFileSync(process.execPath, ['provider.mjs'], {
      input: line,
      encoding: 'utf8',
      env: {},
      timeout: 5000,
      maxBuffer: 65536,
    }),
  [
    {
      id: 'probe-1',
      project: { id: 'shop', revision: 'f'.repeat(64) },
      capability: 'inspect',
      verify: (result) => result.output?.project === 'shop',
    },
  ],
);
console.log(report);
if (!report.ok) process.exitCode = 1;
```

The test package requires at least one passing probe for every declared capability. Case statuses are `passed`, `failed`, `unsupported`, `missing` and `timeout`. At most 64 probes are accepted. IDs must be unique. The transport receives the encoded request and an abort signal. It must enforce termination and cap streamed output itself. A timer cannot interrupt a blocking callback. The optional synchronous `verify` predicate checks domain behavior after envelope validation.

## Public contract

The [typed protocol](../packages/developer-engine/src/extension.ts) and [conformance interface](../packages/developer-engine/src/extension-test.ts) are published through the two CLI subpaths. Import only those subpaths.

| Data           | Required fields                                                  | Optional fields                                |
| -------------- | ---------------------------------------------------------------- | ---------------------------------------------- |
| Manifest       | `protocol: 1`, `id`, `version`, distinct nonempty `capabilities` | `permissions`                                  |
| Request        | `protocol: 1`, unique `id`, `extension`, `project`, `capability` | `limits` on input, `input` JSON payload        |
| Result         | `protocol: 1`, matching `id`, `extension`, `revision`, `status`  | `diagnostics`, successful `graph` and `output` |
| Diagnostic     | `code`, `message`, `severity` of error, warning or info          | `location`                                     |
| Location       | project-relative `file`, one-based `line` and `column`           | exclusive `endLine` and `endColumn` together   |
| Graph proposal | arrays of `nodes` and `edges`                                    | none                                           |

- Project identity is an opaque `id` and a 64-character lowercase hexadecimal source `revision`. Project and extension IDs begin with a lowercase letter and allow lowercase letters, digits, underscore and hyphen, up to 64 characters. Request IDs also permit uppercase and dots. Use a fresh request ID for every operation, including retries. Keep local paths and credentials out of identity fields.
- `parseExtensionManifest` accepts a provider release version of the form `x.y.z` with optional prerelease and build suffixes. `discoverExtensions(manifests, capability?)` accepts up to 64 manifests of 4096 bytes each and rejects duplicate provider IDs before filtering. Capabilities are `inspect`, `analyze`, `context`, `build` and `test`. Permission requests are `read`, `write`, `process` and `network`. Omission requests none. A host may deny any operation.
- Use `createExtensionRequest(manifest, { id, project, capability, input, limits })` and omit unused fields. The SDK refuses undeclared operations. Only send approved, filtered inputs. Negotiate any richer payload schema separately. The envelope treats `input` and `output` as opaque JSON.
- `encodeExtensionRequest` and `parseExtensionRequest` implement one compact UTF-8 JSON line. `serveExtension` reads one request through EOF, writes one response and returns. Keep stdout free of logs. `respondToExtension` handles a frame without using process streams. Parsers accept a single optional LF or CRLF ending. Extra lines, stale results, foreign IDs, unsupported versions and unknown envelope fields fail closed.
- The handler returns `status` and optional response fields. The wrapper binds the correlation fields. A missing capability yields `unsupported` and a thrown handler yields `failed` without exposing the exception. Only `ok` can carry graph additions or output. Hosts use `parseExtensionResult(line, request)` or `validateExtensionResult(value, request)` and independently verify domain semantics.
- Each graph node carries `id`, `kind`, `label` and `location`. Each edge has `from`, `to`, `reason` and `location`. Additions can reference host nodes. The host must namespace provider IDs, resolve endpoints, check file containment, source spans and ownership, and reject collisions. A syntactically valid location grants no file access.

## Limits and compatibility

| Limit         | Default |  Accepted range |
| ------------- | ------: | --------------: |
| `timeoutMs`   |    5000 |         1–60000 |
| `memoryBytes` | 512 MiB |    16 MiB–4 GiB |
| `resultBytes` |  64 KiB | 256 bytes–1 MiB |

A request is capped at 1 MiB. Encoded sizes include the final newline. Results must fit the request's limit, including correlation fields. JSON is limited to depth 24 and 32,768 values. Use plain JSON values and avoid `__proto__`, `constructor` and `prototype` keys. A response supports 256 diagnostics, 1024 nodes and 2048 edges. Duplicate node IDs and invalid relative paths are rejected. No absolute paths or parent traversal are allowed. Time and memory enforcement belong to the execution host.

| Combination                          | Behavior                                                                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Ordinary CLI, no providers installed | Existing commands and checks remain available.                                                                                        |
| Existing backend adapter v1          | Continue using [the backend adapter contract](BACKEND_ADAPTERS.md) and `@srijika/cli/adapter-test`.                                   |
| Minimal v1 client, v1 handler        | Missing limits receive defaults. Omitted input, diagnostics, graph and output are valid.                                              |
| New v1 client, minimal v1 provider   | Request advertised capabilities only. Treat absent evidence as unavailable.                                                           |
| Unsupported protocol or capability   | Reject an unsupported manifest or frame. A valid request for a known but undeclared capability returns `unsupported` at the provider. |

Protocol version 1 is independent of the CLI and provider package versions. Never infer protocol support from a package version. Preserve the v1 envelope for compatible changes. Negotiate new payload fields explicitly. Changes to required fields, wire meaning or incompatible behavior require a new protocol. To migrate an existing backend integration, keep request dispatch and database operations on its adapter. Add an independent inspection entry point using `defineExtension` and expose only reviewed metadata. Remove that entry from the host's discovery list to disable it.

## Reproduce the package checks

```sh
pnpm cli:build
pnpm exec vitest run tests/unit/extension-sdk.unit.test.ts
SRIJIKA_EXTENSION_BENCHMARK=1 node --experimental-strip-types packages/cli/test/guide-extension.mts
```

The standalone test packs the CLI, installs into a fresh directory with lifecycle scripts disabled and compiles an [external provider](../tests/fixtures/extension/provider.mts.in) and [consumer](../tests/fixtures/extension/check.mts.in) against the installed exports. Use `npm_config_offline=true` with a populated package cache. The same checks run in the clean guide and release consumer suites. The benchmark is optional.

On Linux with Node 22.23.4, each scenario started 11 fresh consumer processes. Bytes include the compact discovery and result arrays plus a newline. Active runs launched four trusted providers serially and required four correct results. Timings include process startup, SDK import and the fixture logic. They exclude installation and compilation.

| Scenario                 |    Median |   Maximum |   Response |
| ------------------------ | --------: | --------: | ---------: |
| No providers             |  56.58 ms |  59.16 ms |   30 bytes |
| Four static declarations |  57.18 ms |  63.16 ms |  333 bytes |
| Four completed providers | 280.25 ms | 290.33 ms | 1028 bytes |

These observations measure the example consumer. They provide no guarantee about other providers or isolation overhead.
