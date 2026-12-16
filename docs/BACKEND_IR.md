# Read the backend intermediate representation

Use `srijika backend ir [directory]` to read a backend's resources, routes and required bindings as JSON. The intermediate representation (IR) lets generators work from the same declarations regardless of the server library. Compilation reads source files without starting the application or contacting a database.

**Keep this output on the server or in your build pipeline.** It includes private field definitions and internal operations. Use [`backend export`](BACKEND_PUBLIC_API.md) to produce a public API contract and a frontend client.

## Try it with Orders

From a repository checkout with dependencies installed, build the CLI. Point `api` at the API directory containing `src/features`. The [compiler example](BACKEND_COMPILER.md) is enough to start. An existing workspace needs no declaration rewrite or database migration.

```sh
pnpm cli:build
cli=packages/cli/dist/cli.mjs
api=shop/apps/api
out="$(mktemp -d)"
node "$cli" backend check "$api" --json
node "$cli" backend ir --schema > "$out/schema.json"
node "$cli" backend ir "$api" > "$out/backend.json"
node "$cli" backend ir "$api" --locations > "$out/locations.json"
```

The shell redirects each artifact into a new temporary directory. Omit the directory when running inside the API. Use `--schema` on its own. The `ir` command writes declaration diagnostics to standard error and exits with status 1 on invalid declarations. Check the exit status before consuming the output.

| Output                 | How to use it                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `backend check --json` | Keep existing compiler checks, diagnostics and source-aware model readers working.     |
| `schema.json`          | Validate the portable document against the schema for the supported protocol version.  |
| `backend.json`         | Discover resources and requirements for a server generator.                            |
| `locations.json`       | Resolve declaration identifiers to project files for editor navigation or diagnostics. |

## Read version 1

Select a reader using `kind` and `version`. Version 1 uses `"srijika.backend"` and the integer `1`. Its draft-07 JSON Schema has the ID `urn:srijika:backend:1`. The CLI package version and the IR protocol version are independent. Breaking changes to the format or its meaning require a new protocol version. Reject unknown versions before generating code.

For an existing project, keep `backend check --json` for diagnostics and add a separate `backend ir` step to the build. Read the portable document directly at the root. Its canonical JSON orders resources by ID and sorts object keys, gateway operation lists and requirements. Compare the model separately from the location map. When upgrading, keep the previous schema and a representative fixture, review changes to wire types, routes and access requirements, then rerun the compatibility tests before updating the reader.

Use declared identifiers as keys. The source map uses `orders` for the resource, `orders/field/note` for the field and `orders/operation/read` for the operation. Each location has a project-relative file, one-based line and column, and a half-open UTF-16 offset range. Moving a declaration can change its location without changing its identity. A relationship such as `references: 'customers.id'` points to the named field on another resource.

## Map data and behavior

| IR member                | Generator behavior                                                                                                                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scalars`                | Preserve text, signed 32-bit integers and booleans as distinct types. Use hyphenated UUID strings and UTC millisecond timestamps such as `2026-01-12T08:30:00.000Z`. Gateway integers use the JSON safe integer range. |
| `resources[].fields`     | Require primary and required fields in a complete row. Preserve omission versus explicit `null` for nullable values. Map reserved words locally, for example `class` to `class_` in Python, retaining `class` in JSON. |
| `resources[].operations` | Preserve method, path, policy and success status. A custom operation can declare typed inputs such as `grams: { type: 'integer', required: true }` and an action binding such as `orders.cancel`.                      |
| `requirements`           | Resolve the sorted policy, action, gateway and capability lists against the host. Reject unresolved bindings or missing capabilities such as record locks. Enforce the named policy before dispatch.                   |
| `gateways`               | Read the allowed operations, input and output shapes, timeout and concurrency from each [gateway declaration](BACKEND_GATEWAYS.md).                                                                                    |
| `errors`                 | Preserve the shared mapping of HTTP status to error category, for example `403` to `forbidden`.                                                                                                                        |

In the repository, [`parseBackendIR`](../packages/developer-engine/src/backend/ir-validation.ts) checks the document shape, duplicate resource identifiers, references and consistency of routes and requirements. Use `checkIRBindings(ir, available, locations)` with the host's advertised names to locate missing bindings. Neither check executes policy code.

Keep endpoint URLs, executable paths, credentials, framework annotations, driver types and sync or async execution choices in the host. Changing the HTTP host alone preserves route, policy and migration metadata.

The [adapter contract](BACKEND_ADAPTERS.md) has its own version and optional capability list. Match the IR's named requirements to the host first. An adapter's capability list alone cannot establish that every policy or action is bound.

## Generate a route index

Run this small example in the same shell after producing `backend.json`. It prints one line per operation and leaves source files untouched. The example assumes the document came from a successful local compilation. A reader accepting outside input should also validate the schema, references and required capabilities.

```sh
python3 - "$out/backend.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    ir = json.load(source)
if ir.get("kind") != "srijika.backend" or type(ir.get("version")) is not int or ir["version"] != 1:
    raise SystemExit("Unsupported backend document")
for resource in ir["resources"]:
    for name, op in sorted(resource["operations"].items()):
        print(resource["id"], name, op["method"], op["path"], op["policy"], op["success"])
PY
```

The two-operation compiler example produces these lines.

```text
orders list GET /api/orders staff 200
orders read GET /api/orders/:id staff 200
```

## Check portability

The [Orders comparison across Hono, Rust and Go](BACKEND_GO_PROTOTYPE.md) checks create and read behavior with one declaration and the same generated client.

The [Python reader](../tests/fixtures/backend/ir-reader.py) is a standard-library test fixture. It reads the IR from standard input and writes canonical JSON. Its optional `--row orders` mode accepts an object containing `ir` and `row` and reports invalid values by field path. The round-trip test runs offline with the workspace dependencies installed. It needs no web framework, database or running service. Existing applications do not need Python.

```sh
python3 tests/fixtures/backend/ir-reader.py < "$out/backend.json" > "$out/roundtrip.json"
SRIJIKA_TEST_PYTHON=python3 pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-ir-python.test.ts
```
