# Declare a resource in Go

A Go project can own its resource declarations, policies and actions in Go. Existing TypeScript declarations still work. Choose one declaration per resource across the entire project, regardless of the runtime selected by `--target`.

For example, save this read-only resource in `src/features/orders/orders.resource.go`.

```go
package orders

const OrdersResource = `{
  "id": "orders",
  "fields": {
    "id": {"type": "uuid", "primary": true},
    "note": {"type": "text"},
    "internal_note": {"type": "text", "private": true}
  },
  "operations": {
    "read": {"policy": "staff"}
  }
}`
```

With a `staff` policy bound in [srijika.bindings.json](BACKEND_BINDINGS.md), this exposes `GET /api/orders/:id`. The private field stays in the database and out of the public client. The [complete Orders fixture](../tests/fixtures/backend/go-resource/src/features/orders/orders.resource.go) also declares writes, filters, sorting and a cancellation action.

## Authoring rules

- Keep the directory, filename and JSON `id` identical. Use the exact suffix `.resource.go`. Go compiles the file, so choose the package used by adjacent Go files. The constant name can be unexported. Avoid platform suffixes such as `orders_linux` or `orders_arm64`. Go filters those filenames by build target. Keep an existing TypeScript declaration if its ID requires one of these suffixes.
- Write one named, untyped constant with a single backtick-delimited string. Use UTF-8, LF or CRLF and strict JSON with double-quoted names. Comments may sit outside the literal. The package, constant and JSON share a 28-line budget, excluding blanks and comment-only lines.
- The compiler reads the source directly. It rejects extra declarations, imports, build directives, concatenation, function calls and duplicate JSON keys. Put authentication, policies and operations in separate files. Bind them for each runtime you intend to build.
- Preserve field flags, policy names and relations such as `"references": "buyers.id"`. The referenced field must be a compatible primary or unique key. The [shared model](BACKEND_IR.md) retains the same routes and permission requirements. Keep the model and its source locations private.

## Convert the Orders example

Run exports separately from checks and previews on the same project. The first export may create `.srijika`. If the project root changes during a scan, wait for the writer to finish, inspect the changes and rerun the check before applying a plan.

Start in a repository checkout with the [workspace prerequisites](DEVELOPMENT.md) and Go 1.22 or newer. Build this revision of the CLI. Node.js runs the compiler, migration planner and generator. The resulting Go executable runs independently. This example uses in-memory rows and a demonstration token, so use disposable data.

Run the commands in the same shell. Capture the existing contract, bindings and proposed SQL in a private temporary directory. No database connection is needed.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
mkdir "$api"
cp -R examples/go-orders/src examples/go-orders/go.mod examples/go-orders/srijika.bindings.json "$api/"
snapshot() {
  node "$cli" backend ir "$api" --target go > "$work/$1.ir" &&
  node "$cli" backend bindings "$api" --target go --json > "$work/$1.routes" &&
  node "$cli" backend export "$api" --target go --react --json > "$work/$1.client" &&
  node "$cli" backend migrate plan "$api" --target go --dry-run > "$work/$1.sql"
}
snapshot before
```

Replace the declaration in the temporary copy only. For your own project, translate literal fields and operations, expanding any imported field groups. Keep a backup outside the source tree. Leave the bindings, handwritten Go functions and migration history in place.

```sh
base=src/features/orders/orders.resource
mv "$api/$base.ts" "$work/original.ts"
cp "tests/fixtures/backend/go-resource/$base.go" "$api/$base.go"
node "$cli" backend check "$api" --target go --architecture-only --json
(cd "$api" && GOWORK=off GOPROXY=off go test ./src/features/orders)
snapshot after
for part in ir routes client sql; do
  diff -u "$work/before.$part" "$work/after.$part"
done
node "$cli" backend ir "$api" --target go --locations
```

Each comparison should be silent. Source locations now point into `orders.resource.go`. A change of declaration language alone requires no new migration. If a comparison differs, check field flags, operation inputs, relations and policies before proceeding. To revert, move the Go declaration out of the source tree and restore the original file.

## Build and run

Preview the generated files, then review the plan for conflicts.

```sh
node "$cli" backend generate "$api" --generator go --json > "$work/plan.json"
cat "$work/plan.json"
```

Apply the reviewed plan. The [standalone Go service](BACKEND_GO_SERVICE.md) uses only the standard library and local sources.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator go --apply "$plan"
out="$api/.srijika/generated/backend/go"
(cd "$out" && GOWORK=off GOPROXY=off go build -o "$work/service" ./cmd/srijika-service)
env -i PATH="" "$work/service" <<'NDJSON'
{"method":"GET","path":"/api/orders"}
{"method":"POST","path":"/api/orders","headers":{"authorization":"Bearer demo"},"body":{"note":"Lunch","paid":false}}
NDJSON
```

Expect a 403 response for the anonymous request, then a 201 response with a new ID, `note` and `paid`. Check that `internal_note` stays private.
