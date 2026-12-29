# Product packs

A version 1 product pack groups exact portable module releases. Keep the JSON manifest beside one verified `<digest>.sjm` archive per module. Resolution checks the complete graph in memory. It never imports module source, runs setup text or installs files.

## Local review

Use a project-relative path such as `packs/shop/pack.json`. A complete local pack works offline without registry credentials. Existing standalone archives can stay where they are. Supply only the pinned archives under their digest names.

```ts
import { resolveProductPack } from '@srijika/developer-engine';

const pack = await resolveProductPack(root, 'packs/shop/pack.json', {
  target: 'typescript',
  bindings: ['builtin'],
  sha256: trustedPackDigest,
});
console.log(pack.digest, pack.order, pack.target, pack.bindings);
```

Use the digest obtained from a trusted channel. Omitting it on a local review still checks archive integrity against the supplied manifest. Anyone able to replace the manifest and its archives could change the entire selection. The returned `archives` contain source text and receipts in dependency order. Keep their contents private during review.

The [portable fixture](../packages/developer-engine/test/fixtures/pack-v1.json) and its [canonical checksum](../packages/developer-engine/test/fixtures/pack-v1.sha256) demonstrate the wire format. Its placeholder module digests are for schema tests. Use the exact release checksums when assembling a real pack.

- Use `schemaVersion: 1`, a scoped or unscoped `name`, an exact semantic `version` and 1–128 distinct `modules`. Each pin has `name`, `version` and the lowercase SHA-256 `digest` of the entire archive.
- An optional `blueprint` carries a version 1 blueprint reference, target, bindings and 1–64 direct pins. The outer list must contain exactly those pins and their transitive dependencies. Without a blueprint, every listed module is a root.
- `parseProductPackJson` rejects duplicate keys. `parseProductPack` normalizes plain data. `productPackDigest` hashes compact UTF-8 JSON in fixture field order, with both pin lists sorted by ASCII name and the binding list sorted. File indentation and input field order do not affect it.
- The selected target defaults to the blueprint target, then TypeScript. Bindings default to empty. Provide the capabilities available to the project explicitly. A blueprint cannot grant one. Every release must support the target and fit the declared blueprint capabilities as well as the selected project.
- The manifest limit is 128 KiB. Review allows up to 64 MiB of archive bytes, 32 MiB of decoded files and receipts, and 4,096 files including receipts. Individual portable archive limits still apply. Invalid paths, linked inputs, duplicate feature ownership, file or resource conflicts, cycles, missing dependencies and mismatched pins stop resolution.

## Authorized download

Call `downloadProductPack(root, path, options)` with a trusted pack `sha256`, registry `origin`, `registryId`, Ed25519 `publicKey`, target and bindings. Choose exactly one explicit credential. Use a registry `token` bound to that origin or the `device` ID of a paired checkout with actions scope on the same origin. Keep credentials out of the manifest and project files.

The path can point to a local manifest. To create one, pass its data as `options.manifest`, for example from an authorized pack request. The downloader checks the pack digest before requesting releases. Each release uses the existing signed registry protocol, including identity, byte count, expiry and revocation checks. Downloads use temporary staging. Only after the complete graph passes are missing archives and the manifest written to the project. Matching files are reused. Different files are never replaced. The registry may retain previously authorized releases in the private cache.

## Connected review

The version 1 connector separates review, approval and execution.

1. `nextProductPackIntent` checks the active project and device, verifies the manifest against its request and returns an idle response when there is no work. An already applying request omits the manifest and permits receipt recovery only.
2. The local lifecycle checks the source revision and computes the exact plan. `planProductPackIntent` sends the plan ID, file count and migration digest. No source text is sent.
3. After project approval and separate migration consent when required, `claimProductPackIntent` binds the claim to the project, device, revision, pack digest and plan ID. Confirm the current source and local plan immediately before applying.
4. `receiptProductPackIntent` reports the applied, failed or interrupted outcome. A completed change needs a new source revision. A failed or interrupted change carries a null result revision and can supply a recovery digest. Inspect the local record before retrying an interrupted operation.

These transport functions verify the request and response envelopes. The lifecycle owns source revision checks, local approval, changes to project files and recovery.

Follow the [pack lifecycle guide](PACK-LIFECYCLE.md) to preview, apply and recover a whole release through the CLI.
