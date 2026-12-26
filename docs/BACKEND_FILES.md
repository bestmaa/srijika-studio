# Store uploaded files with a replaceable provider

A file has two identifiers. The **file ID** is what an application saves and passes to the content URL. The **object key** tells the server where to find the bytes. For example, replacing a menu can preserve the file ID while writing a new object key. Moving to another provider can preserve both.

CLI 0.22.0 includes the streaming providers introduced in 0.12.0 for version 2 of the editable TypeScript `file-upload` module. CLI 0.11.0 has the earlier `ObjectStore` interface. Go and Rust offer optional libraries for operations you own. Adding a library alone creates no HTTP routes or tables. Applications without uploads can omit these dependencies.

## Try a private upload

From a [source checkout](DEVELOPMENT.md) on Linux or WSL, run the following in one Bash session. This example creates a disposable TypeScript workspace with SQLite, built-in accounts and a [static admin](BACKEND_STATIC_ADMIN.md). For an existing workspace, stop the API, back up your data and preview the module from the workspace root.

```sh
pnpm cli:build
repo="$PWD"
cli="$repo/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
node "$cli" backend workspace create "$work/shop" --target typescript --database sqlite --apps admin
cd "$work/shop"
node "$cli" add file-upload --app api --dry-run --json
```

Review the proposed files and dependencies. Substitute the returned `planId` for `MODULE_PLAN_ID` below. After applying the source, inspect the separate database plan. Use its `planId` for `DATABASE_PLAN_ID`.

```sh
node "$cli" add file-upload --app api --plan-id MODULE_PLAN_ID
node "$cli" backend setup apps/api --json
```

```sh
node "$cli" backend setup apps/api --apply DATABASE_PLAN_ID
node "$cli" backend setup apps/api --verify
node "$cli" backend admin build . --out "$PWD/admin-dist"
mkdir -m 700 "$work/files"
export SRIJIKA_FILE_ROOT="$work/files"
SRIJIKA_LOCAL_HTTP=1 SRIJIKA_ADMIN_DIST="$PWD/admin-dist" node "$cli" backend serve apps/api --port 3000
```

Visit `http://127.0.0.1:3000/admin`. Read `apps/api/.srijika/owner-setup.txt` privately, create the first owner and sign in. The HTTP cookie exception above is for this loopback example only. From the signed-in page, run this same-origin browser example with synthetic data.

```js
const files = '/api/_modules/file-upload/';
const upload = await fetch(files + 'upload', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ mime: 'text/plain', base64: 'bWVudQ==' }),
});
if (!upload.ok) throw new Error('Upload failed');
const { data } = await upload.json();
const url = files + 'content?id=' + encodeURIComponent(data.id);
const result = await fetch(url);
if (!result.ok || (await result.text()) !== 'menu') throw new Error('Read failed');
```

Keep `data.id`. Open the same URL in a signed-out browser and confirm it refuses the read. The server checks `files.write` and `files.read` in the `global` department for non-owners. Only owners can publish a PNG. Private text must be valid UTF-8 without NUL bytes. The PNG signature check alone cannot validate the decoded image.

The HTTP contract still accepts a bounded base64 upload and returns bytes for content. Streaming is between the operation and provider. Keep credentials on the server, use a private bucket or dedicated absolute directory outside all public roots and check access before opening any stream. Never use a client filename or file ID as the object key.

## Supply a provider

| Operation         | TypeScript `FileProvider`     | Go `files.Provider`     | Rust `srijika_files::Provider` |
| ----------------- | ----------------------------- | ----------------------- | ------------------------------ |
| Create once       | `write(key, source, options)` | `Put(ctx, key, reader)` | `create(key, source, cancel)`  |
| Retrieve          | `read(key, options)`          | `Get(ctx, key, writer)` | `read(key, sink, cancel)`      |
| Inspect byte size | `stat(key, options)`          | `Stat(ctx, key)`        | `metadata(key, cancel)`        |
| Remove if present | `delete(key, options)`        | `Delete(ctx, key)`      | `delete(key, cancel)`          |

Use lowercase UUID keys in `8-4-4-4-12` format. Transfer nonempty objects in chunks of at most 64 KiB. Count bytes while streaming in both directions. The default limit is 524,288 bytes (512 KiB). Stage new data privately, publish only the complete object with a create-only operation and discard partial output on failure. Use an idempotent delete. A failed download can leave a partial sink. Discard it.

Check cancellation between chunks and before publication. Bound any blocking network or filesystem work separately. Map provider failures consistently.

| Status | Meaning                                            |
| ------ | -------------------------------------------------- |
| 400    | Invalid key                                        |
| 404    | Missing object on read or metadata lookup          |
| 409    | Key already exists. Keep the original object.      |
| 413    | Empty or oversized object                          |
| 499    | Cancelled transfer                                 |
| 503    | Storage unavailable or unexpected provider failure |

### TypeScript

The generated `apps/api/src/shared/modules/file-upload/provider.ts` defines `FileProvider`, `FileOptions` and `FileError`. Writes consume an `AsyncIterable<Uint8Array>`. Reads yield the same type. `stat` resolves to `{ size: number }`. Writes and deletes resolve without a value. Pass `{ limit: 524288 }` or include an optional `signal: AbortSignal` when calling a provider directly. Use `validate(key, options)` and `checked(source, options)` from `provider.ts` in your implementation. Throw `new FileError(status)` for a known failure. Keep provider diagnostics private.

Try the [memory provider](../examples/file-provider/memory.ts) and its [data helper](../examples/file-provider/memory-data.ts) in a fresh disposable workspace. Its data disappears on restart. Stop the API and copy both files beside `store.ts`.

```sh
cp "$repo/examples/file-provider/"{memory,memory-data}.ts apps/api/src/shared/modules/file-upload/
```

In `apps/api/srijika.server.ts`, register it once before the existing default export. Keep the existing module router, authentication and policies.

```ts
import * as contract from './src/shared/modules/file-upload/provider.ts';
import { memory } from './src/shared/modules/file-upload/memory.ts';
import { useProvider } from './src/shared/modules/file-upload/store.ts';

useProvider(memory(contract));
```

Restart the API and repeat the browser example with a new upload. Existing `useStore(ObjectStore)` bindings remain available for byte-buffer integrations. To upgrade from version 1, preview `add file-upload` again, merge local edits and review the database plan before applying any change. The two module versions use the same tables.

### Go and Rust

- Go uses `github.com/bestmaa/srijika-studio/packages/go-files`. Open `files.OpenLocal(dir, 0)` for the default limit and defer `Close()` on success. Pass a `context.Context` and `io.Reader` or `io.Writer` to the operation. Check `Metadata.Size` and map errors with `files.Status(err)`.
- Rust uses `srijika-files`. Open `Local::new(path)?` or `Local::with_limit(path, bytes)?`. Supply `Read` or `Write` and an `&AtomicBool` cancellation flag. Check `Metadata.size` and map failures with `error.status`.

For local storage use an absolute path under an existing trusted parent, without symlinks. Keep the directory private with Unix mode `0700` and objects at `0600`. The filesystem must support hard links. The [Go example](../packages/go-files/cmd/example/switch.go) and [Rust example](../crates/backend-files/examples/switch/main.rs) run the same operation against local and in-memory implementations. Keep permission checks and the mapping from file IDs to keys in your operation.

## Migrate without changing references

1. Stop writes, drain requests and back up the database and private objects together. Inventory the authoritative `uploads` rows, including `id`, `object_key`, `size`, `mime` and `published`. Preserve every `file_links` row. A database transfer alone does not copy file bytes.
2. Copy each live object to a separate private destination under the **same object key**. In TypeScript, open the source with `local(absoluteDir)` from `local.ts` and use `await target.write(key, source.read(key, options), options)`. If the destination key already exists, verify it before resuming. Stop on a mismatch.
3. Compare source and destination sizes with the recorded size. Hash the bytes read back from both stores and compare SHA-256 digests. Verify the live key count and references. Register the new provider on every instance, restart and use the original content URLs to check owner, staff and signed-out access.
4. Retain the original store until verification and the rollback window are complete. To revert before writes resume, switch back to the original provider. After new writes, first reconcile changed objects against the live database or restore the matching backup pair.

Use this server-side helper beside `provider.ts` for one reviewed `uploads` row at a time. It leaves the source intact and accepts a previous copy only if the bytes match.

```ts
import { createHash } from 'node:crypto';
import { checked, FileError, type FileProvider } from './provider.ts';

const options = { limit: 524288 };

async function digest(store: FileProvider, key: string, size: number) {
  if ((await store.stat(key, options)).size !== size) throw new Error('Size mismatch');
  const hash = createHash('sha256');
  let total = 0;
  for await (const part of checked(store.read(key, options), options)) {
    hash.update(part);
    total += part.byteLength;
  }
  if (total !== size) throw new Error('Incomplete read');
  return hash.digest('hex');
}

export async function copy(from: FileProvider, to: FileProvider, key: string, size: number) {
  const expected = await digest(from, key, size);
  try {
    await to.write(key, from.read(key, options), options);
  } catch (error) {
    if (!(error instanceof FileError) || error.status !== 409) throw error;
  }
  if ((await digest(to, key, size)) !== expected) throw new Error('Checksum mismatch');
}
```

## Clean up safely

Register each use with `POST /api/_modules/file-upload/attach` and `{ id, reference }`. Detach the same reference before replacement or deletion. The module returns 409 while a reference remains. Replacement writes a new key and retires the previous one after commit.

The native examples assume a failed save means the database rolled back. In each runtime, remove only newly created objects after a confirmed rollback. Use a fresh cancellation context for cleanup. If commit status is uncertain, reconcile against the database first. For interrupted work or failed deletions, compare private storage with the live keys, wait for active transfers to finish, recheck references and retry deletion only for confirmed orphans. Keep recovery copies out of automated cleanup.

## Verify locally

From the repository root, use Node.js, Go 1.25+ with a C compiler for the race check, and the pinned Rust toolchain. To include PostgreSQL integration tests, first set `export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"` with the PostgreSQL server tools installed.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts --maxWorkers=2 test/modules.test.ts test/backend-file-providers.test.ts
(cd packages/go-files && GOWORK=off go test -race ./... && GOWORK=off go run ./cmd/example)
cargo test --locked --manifest-path crates/backend-files/Cargo.toml
cargo run --locked --manifest-path crates/backend-files/Cargo.toml --example switch
```

The [module tests](../packages/developer-engine/test/modules.test.ts) exercise the HTTP client and access checks. The [provider tests](../packages/developer-engine/test/backend-file-providers.test.ts) cover size limits, interrupted transfers, create conflicts and cleanup. Run equivalent checks before deploying a custom implementation.
