# Move a reviewed feature between projects offline

Use a development build of `srijika module --help`. These commands use local
files and require no account, network connection or package manager. Stop
concurrent writers and save both projects in version control first.

## Prepare a release

Suppose `shop` owns `src/features/orders` and `store` has a compatible project
layout with that directory free. Both projects must be marked. For a service
or version 3 mixed workspace, use the same registered app path on both sides,
such as `api/src/features/orders`. Paths in the archive stay relative to the
project or workspace root.

Save this example as `shop/release.json`. Replace the sample notice with the
complete license and copyright notices required for your distribution.
Review the permissions, runtime, required bindings, setup and any exact
dependency versions before packing.

```json
{
  "name": "@shop/orders",
  "version": "1.0.0",
  "targets": [{ "target": "typescript", "requires": [] }],
  "dependencies": [],
  "permissions": ["orders.read"],
  "setup": ["Review access to orders."],
  "notices": ["Copyright Example Shop. Example license notice."]
}
```

Use the [feature preview](FEATURE-EXPORT.md) to inspect every selected file,
shared dependency, consumer and resource. Replace `FEATURE_ID` with its
`planId`. Pack checks the selection again and creates a new file exclusively.

```sh
srijika module extract src/features/orders --project shop --json
srijika module pack src/features/orders --project shop --release release.json --out orders.sjm --plan-id FEATURE_ID --json
```

Pack derives the file list, digests and owned resources from reviewed source.
The release file supplies the remaining [manifest fields](PORTABLE-MODULES.md)
and one to 32 notices. For a dependency, use an entry such as
`{"name":"@shop/money","version":"1.2.0"}`. Install prerequisites first.
A dependency does not bundle its source. Check shared imports and host
registration separately.

## Verify and install

Copy `shop/orders.sjm` to `store/orders.sjm` through a trusted channel.
Verify the publisher and obtain the `sha256` printed by pack independently.
An internal checksum can detect corruption. Anyone who can replace the
archive can also replace its internal checksum. Inspect source before
building or running the receiving project.

```sh
srijika module install orders.sjm --project store --sha256 TRUSTED_SHA256 --dry-run --json
srijika module install orders.sjm --project store --sha256 TRUSTED_SHA256 --plan-id INSTALL_ID --json
```

The first command previews by default. Check the full digest, destination
paths, dependency pins, license notices, requested permissions, setup text
and proposed migration SQL. Use the **destination** preview's `planId` as
`INSTALL_ID`. Repeat the same options on apply. When required, add
`--bindings files,queue` to both commands to declare the bindings available
for the installed catalog. Frontend projects use the TypeScript target.

The installer verifies every byte before writing, rechecks existing receipts
and refuses to merge into an occupied feature directory. It creates the
reviewed files and an app-local `srijika.portable/<digest>.json` receipt
containing the manifest, notices and integrity value. Keep receipts with
the installed source. No package scripts or setup instructions run. The
installer grants no permissions and applies no migrations. Review migration
history and follow your backend's normal migration workflow separately.

## Retry and recover

A fresh preview of an intact installation returns `unchanged: true`. Applying
that preview writes nothing. After a stale preview, review the current files
and request a new ID. If a receipt or installed source changed, compare the
pair with version control. Restore one consistent revision before retrying.
If a write fails, check the reported rollback and preserve concurrent changes.
Use a separate release review for an upgrade.

Only one installer can update an app's catalog at a time. Wait for an
active install to finish and preview again. If an interrupted process left
the app's `srijika.portable.lock` directory, first confirm that no installer
is running and check the source and receipts. Remove only the empty lock
directory before retrying.

Version 1 uses bounded UTF-8 JSON with ordered relative paths, text payloads,
SHA-256 digests and no timestamps or absolute build paths. Packing identical
inputs twice produces identical bytes. Avoid editing or reformatting the
archive. Extra fields, traversal, symlinks, hard-linked inputs, package
manifests and unsupported file types fail validation. The archive limit is
36 MiB, with the [selection limits](FEATURE-EXPORT.md) on decoded files.
The app inventory accepts at most 128 receipts and 4,096 files including
receipts, totaling at most 32 MiB.
