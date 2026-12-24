# Private extension distribution

Use `@srijika/cli/extension-registry` from a trusted local host. The [version 1 SDK](EXTENSION-SDK.md) defines the manifest. Distribute a reviewed manifest, runtime mode and lowercase SHA-256 of the exact single-file module through an authenticated team channel. Verify the publisher separately. A matching hash alone cannot establish who published the bytes.

Discovery is offline. Listing, resolution, preview and installation never import, compile or execute the module. No command automatically selects an endpoint, contacts a public catalog or registers a provider.

## Install from a local file

The host supplies a trusted project root, file path and pin. Use exact semantic versions, including any prerelease part. The initial preview has no filesystem writes.

```ts
import {
  resolveExtension,
  listInstalledExtensions,
  previewExtensionChange,
  applyExtensionChange,
  type ExtensionPin,
  type ExtensionChange,
} from '@srijika/cli/extension-registry';

async function prepare(root: string, file: string, pin: ExtensionPin) {
  const resolved = await resolveExtension(root, pin, { kind: 'local', file });
  const change: ExtensionChange = { action: 'install', package: resolved };
  const preview = await previewExtensionChange(root, change);
  return { change, preview };
}

async function commit(root: string, change: ExtensionChange, approvedReview: string) {
  const { retained } = await applyExtensionChange(root, change, approvedReview);
  return { retained, installed: await listInstalledExtensions(root) };
}
```

Show the reviewer `preview` and the verified source. Review the publisher, action, mode, digest, added and removed permissions and capabilities, and every module in `remove`. Pass the accepted `preview.review` to `commit` only after independent approval. Keep `change` local because it contains the module bytes. The review digest binds the project identity, lock contents, project disclosure revision and proposed change. It is a freshness check. The host enforces authorization.

A pin contains `{ manifest, mode, sha256 }`. Choose `wasm` or `trusted-js`. Only no permissions or `read` are supported. The SDK rejects unsupported protocols, version ranges, unsafe names, permission escalation beyond this set, invalid UTF-8 or binary headers and mismatched bytes. These checks do not establish that the module can run successfully. Reserve JavaScript for reviewed trusted code. The [runtime](EXTENSION-RUNTIME.md) separately checks isolation, limits, authorization and the result contract.

## Private registry

A private host can supply a callback instead of a file. For example, pass the following source to `resolveExtension`. Here `teamStore` is a trusted host dependency configured separately from the project.

```ts
const source = {
  kind: 'private',
  read: ({ id, version, sha256 }, signal) =>
    teamStore.readModule({ id, version, sha256, signal, maxBytes: 1_048_576 }),
} satisfies import('@srijika/cli/extension-registry').ExtensionSource;
```

Only this callback can request private bytes. The SDK passes the requested ID, exact version, hash and abort signal to it once on a miss. The callback must restrict destinations, authenticate the publisher and connection, reject redirects, enforce the byte limit while streaming and stop on abort. The SDK stops waiting after ten seconds and checks the returned bytes again. Never pass a callback or address loaded from a project or an untrusted lockfile. Keep credentials, registry URLs, private names and source material out of logs and public packages. No source URL, local origin path or credentials are stored by the SDK. Callback errors are replaced with a generic failure. No other registry is queried.

A verified local module is reused before asking any source. Omitting the source enforces offline resolution. A missing module then fails, and tampered bytes always fail integrity checks. There is no fallback to a different release. Avoid sharing private locks, registrations, reviews or module directories in public checkouts, build contexts or support bundles. Restrict access to the project and set appropriate ignore rules before installing.

## Lock and rollback

`srijika.extensions.lock.json` has `version: 1` and sorted `entries`, each containing a `current` pin and an optional `previous` pin. Paths derive from the pin as `extensions/<id>/<sha256>.mjs` or `.wasm`. New files use mode 0600 and new directories 0700 where supported. Use operating system access controls on shared machines. Project disclosure exclusions are enforced. The lock supports 32 IDs, one previous release each, a 128 KiB lock and 1 MiB per module. A copied lock lists absent modules as unavailable. Restore an independently reviewed exact pin from a trusted source with the same install flow. To restore a previous pin for offline rollback, retain the matching module file with the lock.

- Upgrade by preparing a higher version. The old current module must still verify. The preview includes changes to permissions and capabilities. Replacing bytes under an existing version is refused.
- To roll back, preview and approve `{ action: 'rollback', id }`. It rechecks the previous module offline and swaps the two pins. A missing or changed target blocks the rollback.
- To remove, unregister the provider first, then preview and approve `{ action: 'remove', id }`. Removal and upgrades prune only reviewed paths outside the two-pin window. Still-registered modules block pruning. Files whose integrity cannot be confirmed remain on disk and appear in `retained`.

Use a private checkout with cooperative writers. Changes serialize through a local directory lock and publish the lockfile by atomic rename. Module storage and pruning are separate operations. A failed write or crash can leave an unreferenced file or a stale writer directory. Inspect those locally and check for active writers before manual cleanup. No recursive deletion or unreviewed garbage collection runs.

## Registration is separate

For [project providers](PROJECT-PROVIDERS.md), use the selected listing's `current.pin.manifest`, `current.pin.mode` and `current.module` in a reviewed `srijika.providers.json` row. Choose the permitted source paths explicitly. Preview and authorize a run through the provider host. Installation, upgrade and rollback leave this registration unchanged. Update it explicitly to switch versions, review a fresh run plan and rerun the project checks. A registry approval grants no execution rights.

## Verification

Run `SRIJIKA_REGISTRY_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/extension-registry.unit.test.ts`. On Linux with Node 24.19.0, a single cold resolution against the isolated loopback fixture took 18.45 ms and made one HTTP request. The next ten verified resolutions averaged 5.00 ms each and made zero requests. These times include policy and filesystem checks and exclude installation. No external service was contacted. The provider test separately checks a passing release, a failing upgrade and a passing rollback on hosts with runtime isolation.

## Public distribution

There is no public catalog. Enabling one requires a separate review of package ownership and identity, moderation and abuse handling, revocation and incident response, and distribution policy including provenance, licensing, privacy, retention and user consent. Keep public discovery disabled until those decisions and their enforcement are approved.
