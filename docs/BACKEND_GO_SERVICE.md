# Generate a standalone Go service

Run `srijika backend generate [directory] --generator go` with [CLI 0.12.0](BACKEND_PATHS.md#install-the-candidate). It reads the [shared resource model](BACKEND_IR.md), checks the Go sources and emits a module that calls your handwritten functions. The compiled service runs without Node.js.

Start with [Go Orders](../examples/go-orders/README.md) to preview, apply and build in a temporary copy. It uses the same [Orders declaration](../examples/go-orders/src/features/orders/orders.resource.ts) as the [Rust service](BACKEND_RUST_SERVICE.md). The fixed `Bearer demo` credential and in-memory store are for local testing.

To keep the resource in Go as well, follow [Declare a resource in Go](BACKEND_GO_DECLARATIONS.md). It includes a conversion check for the Orders contract, permissions and migration plan.

## Exercise the API

In the same shell as the example, run `"$bin"` again. The process reads one JSON request per line and writes one `{status, body}` reply. Keep each UTF-8 request within 1 MiB. Create an order and copy `body.data.id`.

```text
{"method":"POST","path":"/api/orders","headers":{"authorization":"Bearer demo"},"body":{"note":"Lunch","paid":false,"amount":1200}}
```

Replace `ORDER_ID` with that UUID. Send each line to the **same process** and finish with Ctrl+D.

```text
{"method":"PATCH","path":"/api/orders/ORDER_ID","headers":{"authorization":"Bearer demo"},"body":{"amount":null}}
{"method":"POST","path":"/api/orders/ORDER_ID/cancel","headers":{"authorization":"Bearer demo"},"body":{"reason":"Duplicate"}}
{"method":"GET","path":"/api/orders/ORDER_ID","headers":{"authorization":"Bearer demo"}}
{"method":"GET","path":"/api/orders?filter.note=Duplicate&sort=-note&limit=1","headers":{"authorization":"Bearer demo"}}
{"method":"DELETE","path":"/api/orders/ORDER_ID","headers":{"authorization":"Bearer demo"}}
{"method":"GET","path":"/api/orders/ORDER_ID","headers":{"authorization":"Bearer demo"}}
```

Creation returns 201. The next four requests return 200. Check that `amount` was cleared, `paid` stayed false and the action changed `note` to `Duplicate`. The private `internal_note` never appears in the response. Delete returns 204 with `body: null`. Reading the deleted order returns 404.

## Find the entry points

The project owns `go.mod`, `srijika.bindings.json` and `src/`. The generator owns `.srijika/generated/backend/go/`. Keep that directory private. Use [backend export](BACKEND_PUBLIC_API.md) with `--target go` to share the public client.

| Generated path                                    | Purpose                                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `go.mod`                                          | Declares `srijika.local/service` and maps the application module to the API root.                                   |
| `cmd/srijika-service/main.go`                     | Connects the in-memory service to standard input and output.                                                        |
| `model/contract.go`                               | Exposes the request, reply, call and error types shared by the service and hooks.                                   |
| `model/models.go`                                 | Defines rows and typed inputs, including `Row_orders`, `Create_orders`, `Update_orders` and `Action_orders_cancel`. |
| `bindings.go`                                     | Registers the resource operations and connects the named Go functions.                                              |
| `service.go`, `execute.go`, `invoke.go`           | Match a request, authorize it and call the typed operation.                                                         |
| `input.go`, `values.go`, `query.go`, `failure.go` | Validate input, filter and sort lists and map errors to replies.                                                    |
| `store.go`                                        | Defines the repository interface and in-memory implementation.                                                      |
| `manifest.json`                                   | Records ownership, source identifiers and file hashes.                                                              |

Build from the generated module with the original source tree in place. The generated main module provides `srijika.local/service/model` to the handwritten packages. Building only the API root cannot resolve these types by itself. The [example](../examples/go-orders/go.mod) uses the standard library. If a hook adds dependencies, check module resolution from the generated build directory. Go only applies replacements from the active main module or workspace.

## Build with local dependency replacements

If a handwritten hook imports a package mapped by a local `replace` in the API's `go.mod`, make both modules active in a temporary workspace. Use the `api`, `out` and `bin` paths from the example. Keep the workspace and binary outside the generated files.

```sh
workspace="$(mktemp -d)"
(cd "$workspace" && GOWORK=off go work init "$api" "$out")
(cd "$out" && GOWORK="$workspace/go.work" go build -mod=readonly -o "$bin" ./cmd/srijika-service)
```

This keeps project replacements available without editing generated module files. Resolve third-party versions and checksums in the project before building. The generated service imports your project from `srijika.local/service`. Keep hook packages public and in the root module. A module such as `example.org/team/internal/orders` restricts imports to `example.org/team` and will fail planning.

## Add business logic

1. Declare the operation, policy and input in the resource. `orders.cancel` uses the `staff` policy and requires a text `reason`. Use the same operation ID in [the binding map](../examples/go-orders/srijika.bindings.json).
2. Map `providers.authenticate` to `Identify` and `policies.staff` to `Staff` in [shared access](../examples/go-orders/src/shared/access/access.go). The example maps a missing or unrecognized credential to an empty principal and checks `call.Principal` in the policy. Replace the demonstration check with your trusted provider.
3. Implement [Cancel](../examples/go-orders/src/features/orders/operations/cancel/cancel.go) in its operation package. It receives a context, call, stored row and validated action input. Return the changed row and `nil` to save it. Return an error to abort the write.

For example, to refuse a blank cancellation reason, import `"strings"` and insert this guard before assigning `row.F_note` in the temporary copy.

```go
if strings.TrimSpace(input.F_reason) == "" {
    return row, model.ErrInvalid
}
```

A guard may return `model.ErrInvalid` (400), `model.ErrForbidden` (403), `model.ErrNotFound` (404) or `model.ErrConflict` (409). Keep details of unexpected errors private.

The Go field `F_note` appears as `note` in JSON. Integers use `int32`, UUIDs and timestamps use strings, and timestamps are returned as UTC milliseconds. Optional stored fields use pointers. An optional `model.Input[T]` with `Present == false` means the caller omitted the field. When present, a nil `Value` represents JSON null. A non-nil pointer preserves values such as `false` and `0`. The resource controls which fields can be filtered, sorted, returned or written.

## Rebuild safely

Provide a root `go.mod` with a module path distinct from `srijika.local/service`. A binding must name an exported function in an active, non-test file of that root module. Keep bindings outside `internal` and `package main`. Generation checks [ownership and the 28-line budget](BACKEND_GO_ARCHITECTURE.md). Match the checker configuration to the Go build tags.

Repeat the [preview and apply steps](BACKEND_GENERATION.md#preview-and-apply) with `--generator go` after changing the resource or bindings. Inspect conflicts before applying. A change to a function body can leave generated files unchanged. Recompile to include the new behavior.

```sh
(cd "$out" && GOWORK=off GOPROXY=off go build -o "$bin" ./cmd/srijika-service)
```

Repeat the request sequence. With the guard in place, a cancellation with `{"reason":" "}` returns 400. The previous note remains intact. A missing hook stops generation. A wrong Go function signature fails compilation.

## Replace the transport or storage

Create one service with `service.New(service.NewMemory())` and reuse it across calls. A custom transport translates requests to `model.Request` with `Method`, `Path` including the query, lowercase header keys in `Headers` and JSON bytes in `Body`. Call `Dispatch(ctx, request)` and return `reply.Status` and `reply.Body`. Preserve cancellation and deadlines through your hooks.

The sample host uses a background context for each line. Pass a cancellable request context in a network adapter. Check the context in long-running functions.

A custom `service.Repository` implements `Transaction(context.Context, string, func(service.Rows) error) error`. Isolate a resource's rows for the callback. Publish changes only on success with an active context. Roll back on error or cancellation before commit. Keep external effects separate from that transaction.

The generator supports canonical managed routes. It rejects aliases, external routes, gateway bindings, resource references and non-primary unique constraints. Creation requires writable values for required fields other than the generated UUID key.

The supplied executable opens no network port. Each process starts with an empty store and loses its data on exit. To serve requests over HTTP, use the [Go HTTP adapters](BACKEND_GO_HTTP.md) with the standard library, Chi or a custom router. For persistent CRUD, managed URL aliases and transactional actions, see [Go Orders on PostgreSQL](BACKEND_GO_OPERATIONS.md). For the storage interface alone, see [PostgreSQL from Go](BACKEND_GO_POSTGRES.md).

## Verify a regenerated project

From the repository root, run the [integration test](../packages/developer-engine/test/backend-go-service.test.ts) with Go available on `PATH`.

```sh
SRIJIKA_TEST_GO=1 pnpm --filter @srijika/developer-engine exec vitest run \
  --config vitest.config.ts test/backend-go-service.test.ts
```

Confirm the test ran. It checks generation, compilation and the standalone executable against the [Orders fixtures](BACKEND_GO_PROTOTYPE.md), then tests regeneration and handwritten code ownership.
