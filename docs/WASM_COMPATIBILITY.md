# Review WebAssembly interface compatibility

Srijika compares the binary imports and exports and TypeScript declaration
signatures of a reviewed Rust-to-web binding. Use the version 1
srijika.web-bindings.json manifest to select the Cargo target and record the
source revision and digests of its generated JavaScript, declarations and
WebAssembly binary.

## Check a reviewed interface

```sh
srijika wasm snapshot ./project --json > ./project/wasm-baseline.json
srijika wasm check ./project --baseline wasm-baseline.json
```

Create the baseline from a known-good checkout and review it with the consumer
before committing that JSON. Keep it unchanged while checking a candidate
checkout. Review changes against the baseline before replacing it. In CI,
retain the review-approved baseline and use the command's exit status.
An exit code of 0 indicates compatible supported interfaces, 1 indicates a
known break, and 2 means the check could not establish compatibility. An
invalid or unavailable baseline is an error. Add --json for the comparison
with binding, import, export, mapping and declaration changes.

Version 1 compares WebAssembly core binary version 1 function, memory, table
and global descriptors. Function signatures support numeric primitives and
the standard funcref and externref reference types. Added export names are
compatible. Removed export names, new host import requirements and changed
binary signatures are breaking. Removing a host import requirement is
compatible. The comparison is conservative about descriptor changes such as
memory limits.

The declaration snapshot supports mapped named function declarations with
scalar types number, bigint, string, boolean, null, undefined and void.
Parameter names can change. Adding a trailing optional TypeScript parameter
is compatible when the prior parameters and return type stay the same. A
change to the corresponding binary descriptor is still reported. Generic
signatures, overloads, unions, declaration re-exports and other unsupported
forms produce unknown results. The check also reports unknown when it sees
missing artifacts, stale source revisions, unverified digests or withheld
references. It validates the binary and scans declarations without running
the module or invoking a build. It checks public interfaces and does not
establish that behavior stayed the same.

## Generate a typed client

Build the Rust/WebAssembly project with its reviewed build command and refresh
the manifest digests before planning the client. Generation re-exports the
selected ESM module's mapped functions and emits matching declarations from
the supported snapshot. The original module and hand-written files stay in
place. The project's runtime should load and initialize its WebAssembly
module as usual.

```sh
srijika wasm client ./project --module pkg/math.mjs --json
srijika wasm client ./project --module pkg/math.mjs --apply <plan-id>
```

Review the planned files and use the printed plan ID. The wrapper
client.mjs and client.d.mts live in a dedicated, content-addressed directory
under .srijika/artifacts/web. Repeating an unchanged plan reuses its verified
client. A changed binding produces a new plan and leaves the previous client
in place. Compile a consumer against the printed client path before switching
it over.

To roll back, restore the reviewed Rust, generated binding files and manifest
together. Switch the consumer to the earlier client path after confirming it
still matches those inputs. Retain or restore the corresponding reviewed
baseline. If a plan stopped during generation or an output was manually
edited, inspect that directory before moving it aside, then review and apply
the plan again. Generated clients with a valid receipt can use the regular
web artifact preview and cleanup commands.

## Verify with paired fixtures

```sh
SRIJIKA_WASM_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/wasm-compatibility.unit.test.ts
```

The fixtures pair Cargo source revisions with validated WebAssembly modules
and real TypeScript declarations. Six labeled pairs cover unchanged,
optional, breaking and unknown interfaces. All six matched the expected
classification. On Node.js 22.23.4 under WSL2 on a Ryzen 7 8700G, 600 comparisons of already indexed pairs took 34.3 ms, or 57.1 µs per comparison. The CLI
test compiles a consumer with TypeScript's NodeNext resolution against the
generated client declarations and checks that they reject a string where the
binding requires a number.
