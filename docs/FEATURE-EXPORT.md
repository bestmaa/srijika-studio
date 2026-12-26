# Review a feature for reuse

Run the development CLI from a marked project. Choose one directory under
the configured React feature root, `src/features` for a backend, or
`public/src/features` for a browser project. In a service or version 3 mixed
workspace, include the registered app directory in the path.

```sh
srijika module extract src/features/orders --project shop --json
srijika module extract apps/api/src/features/orders --project workspace --json
```

Review the relative paths, roles and SHA-256 digests in `files`. Inspect the
source locally. Check the owned resource IDs in `resources` and the operation
names in `operations`. The graph can identify callers and dependencies outside
this directory. A similarly named directory in another app stays separate.

- A `shared` edge points to a dependency outside the selection. Arrange for it
  to be available in the destination.
- A `consumer` edge identifies a caller. Keep the public entry point stable
  and run the caller's tests after extraction.
- An `unresolved` edge blocks export. Check the reported file and line, replace
  computed imports with explicit dependencies and review excluded references.

Only the selected feature contributes files. Other apps, shared source,
provider configuration, databases, record directories, hidden files and
generated output stay out. Edges only show a related path within the selected
app when disclosure permits it. The scanner accepts UTF-8 JavaScript,
TypeScript, Go, Rust, Python, CSS and Markdown. It checks local disclosure
rules and common credential patterns. These checks cannot detect every
embedded secret or sample copied from production. Remove sensitive material
before approval.

Check the spelling of every directory. Two paths that differ only in the
case of a directory name conflict even if their filenames differ. Local
script imports of missing styles, excluded files or unsupported assets such
as JSON and images block approval. Review stylesheet references separately.

Links, nested projects, ownership conflicts, withheld content and incomplete
analysis can stop a review. Keep the selection within 512 files, 1 MiB each
and 16 MiB total. The project graph has its own source limits. A blocked
preview exits nonzero and gives no plan ID.

## Split a shared dependency

Suppose Orders and Refunds both use the money calculation in
`src/features/orders/total.ts`. Move the calculation and its tests to
`src/shared/money`, expose a small public entry point and update both callers.
Run both feature suites. Preview Orders again and check that the dependency
appears as shared. Release the shared code separately and declare its exact
version in the [portable manifest](PORTABLE-MODULES.md). Keep credentials in
the destination's provider configuration.

## Approve the selection

Replace `REVIEWED_ID` with the `planId` from the matching preview.

```sh
srijika module extract src/features/orders --project shop --plan-id REVIEWED_ID --json
```

Approval rebuilds the graph and checks the file bytes and disclosure policy.
On a stale ID, review the new preview. The CLI returns metadata with
`reviewed: true` and leaves the checkout untouched. In the developer engine,
`planFeatureExport(root, feature)` returns the preview and
`exportFeature(root, feature, planId)` returns the verified selection and a
`contents` map keyed by relative path. The [offline packaging command](LOCAL-MODULE-ARCHIVES.md) uses those bytes.
No project code runs during review.
