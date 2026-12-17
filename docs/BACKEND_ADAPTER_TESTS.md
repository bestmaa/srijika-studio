# Test an adapter before publishing

Use `runAdapterConformance` from `@srijika/cli/adapter-test` to check a host against [adapter contract v1](BACKEND_ADAPTERS.md). This entry point is available in source builds. The published 0.11.0 package predates it.

Each run uses a disposable SQLite database and synthetic requests. The runner manages setup and shutdown. Use a fresh adapter per run. Give any external providers isolated test storage, queues and gateway endpoints. The SQLite fixture cannot isolate services you supply.

## Run the reference adapter

Start at the repository root with the [workspace dependencies installed](DEVELOPMENT.md). Build and pack the CLI, then install the archive in a clean directory outside the workspace. This verifies that the test imports resolve through the distributed package.

```sh
pnpm cli:build
demo="$(mktemp -d)"
(cd packages/cli && npm pack --offline --ignore-scripts --pack-destination "$demo")
cd "$demo"
printf '%s\n' '{"name":"adapter-check","private":true,"type":"module","packageManager":"pnpm@11.18.0"}' > package.json
pnpm add -D ./srijika-cli-*.tgz typescript@6.0.3 @types/node@22.19.21
```

Save this as `check.ts` in that directory. It writes the complete report to standard output and sets a failing exit code when the host breaks the contract.

```ts
import { createExampleSubject, runAdapterConformance } from '@srijika/cli/adapter-test';

const report = await runAdapterConformance(createExampleSubject());
console.log(JSON.stringify(report, null, 2));
if (report.contractVersion !== 1 || !report.ok) process.exitCode = 1;
```

```sh
pnpm exec tsc --noEmit --strict --module nodenext --target es2023 --types node check.ts
node check.ts
```

Expect `contractVersion: 1`, `ok: true` and a `cases` array. Each case contains an `id`, a `status` and an optional `message`. The reference host passes eight core cases covering startup, routing, authentication, denied operations, public field projection, rollback, timeout and shutdown. Its five optional capabilities appear as `unsupported`.

## Compare the two HTTP hosts

From the repository root with [workspace dependencies installed](DEVELOPMENT.md), run the suite against Hono and the [standalone Node HTTP host](../examples/node-http/README.md).

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-http-adapters.test.ts
```

Also run the [Orders compatibility checks](BACKEND_ORDERS_COMPATIBILITY.md) to compare the same resource actions, permissions, gateway failures and session lifecycle over HTTP on PostgreSQL.

## Exercise your own host

Replace `createExampleSubject()` in `check.ts` with an `AdapterSubject` from your installed adapter package. Supply its `adapter` and a `request(request: Request): Promise<Response>` function that goes through the actual host. Calling the dispatcher directly in the test could hide a broken transport.

- Preserve the URL path and query, method, headers including cookies, body and response status.
- Forward the abort signal to interrupt pending work. On cancellation return HTTP 504 or reject with `AbortError`. After shutdown reject new requests or return HTTP 503.
- Declare the capabilities your adapter supports. Pass application requirements as the second argument, for example `{ required: ['sessions', 'storage'], timeoutMs: 5000 }`. Missing required capabilities fail by name before startup. Each check defaults to 5000 ms. Choose a whole number from 1 to 60000 for `timeoutMs`.

| Case status   | Meaning                                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `passed`      | The case met its expectations.                                                                                                   |
| `unsupported` | The host omitted an optional capability. This alone allows a passing report.                                                     |
| `failed`      | A mandatory check failed, a required capability is absent or a claimed capability did not work. Inspect its case ID and message. |

Sessions are checked automatically when advertised. For other claimed capabilities provide asynchronous methods under `subject.probes`. Use the supplied keys only within disposable test resources and honor the abort signal.

| Probe                 | Required behavior                                                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `storage` and `cache` | `write(key, value, signal)`, `read(key, signal)` and `remove(key, signal)`. A read returns the stored string or `null` when absent. |
| `queues`              | `send(key, value, signal)` and `receive(key, signal)`. Return the queued string or `null` immediately when empty.                   |
| `gateways`            | `invoke({ id }, signal)` returns an object with the same numeric `id`.                                                              |

## Check that a broken adapter fails

Save the following as `incomplete.ts`. It deliberately reports success for a forbidden operation. Successful requests still pass through unchanged.

```ts
import { createExampleSubject, runAdapterConformance } from '@srijika/cli/adapter-test';

const example = createExampleSubject();
const report = await runAdapterConformance({
  ...example,
  async request(request) {
    const response = await example.request(request);
    return response.status === 403 ? Response.json({ data: [] }) : response;
  },
});
const denied = report.cases.find((test) => test.id === 'denied-operation');
if (report.ok || denied?.status !== 'failed') throw new Error('Expected a denial failure');
console.log(denied);
```

Run `node incomplete.ts`. This negative control succeeds only when the runner detects the broken denial.

## Use the report in CI

Before publishing, install the packaged candidate and matching test dependency in a clean consumer project. Use its real subject in `check.ts`. Include all capabilities promised by that release in `required`, so removing one cannot silently turn a failing case into an optional skip.

```sh
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit --strict --module nodenext --target es2023 --types node check.ts
node check.ts > adapter-report.json
```

Keep the report as a CI artifact even when the command fails. Block publication on a nonzero exit code, missing report, incompatible contract version or failed case. Review unsupported features against your published support matrix.
