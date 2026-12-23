# Connect a Go HTTP router

Start with the [standard server](../examples/go-http/README.md). It builds offline with Go 1.22 or newer once the [Go service](BACKEND_GO_SERVICE.md) is generated. Then [switch to Chi](../examples/go-chi/README.md) in the same workspace. Only the Chi module imports the third-party router. Keep the same resource, Go bindings and [generated client](BACKEND_PUBLIC_API.md). Change the client's base URL to the listener's address.

These source examples run on loopback. Each process starts with an empty in-memory store and recognizes `Bearer demo`. Replace the demo identity and repository before using real data. For a host that uses the adapter with persistent data, see [Go Orders on PostgreSQL](BACKEND_GO_OPERATIONS.md).

## Mount in an existing server

Use the modules in the [standard example's workspace](../examples/go-http/README.md#prepare-the-service). Create one service with `service.New(service.NewMemory())` from `srijika.local/service`. Pass it as the dispatcher when wiring your existing mux at startup.

```go
package host

import (
    "net/http"
    "time"

    "example.org/orders-http/adapter"
    "example.org/orders-http/routing"
    "example.org/orders-http/standard"
)

func MountOrders(mux *http.ServeMux, dispatcher adapter.Dispatcher) (http.Handler, error) {
    a, err := adapter.New(dispatcher, adapter.Options{
        Concurrency: 32, Deadline: 5 * time.Second,
    })
    if err != nil {
        return nil, err
    }
    standard.Mount(mux, a)
    return routing.Canonical(mux), nil
}
```

Check the error and set `srv.Handler` to the returned handler. Register other routes such as `GET /health` on the same mux. [Mount](../examples/go-http/standard/routes.go) registers the generated paths once and leaves unknown paths to your mux. For a dedicated listener, `standard.Router(a)` builds a fresh mux with JSON errors.

`routing.Canonical` checks all paths it wraps. It rejects escaped paths, duplicate separators, dot segments and trailing slashes before the mux can redirect or rewrite them. If other routes need those forms, isolate the API on its own handler and preserve the original request path.

## Keep existing Go URLs

For a hybrid workspace using `go-postgres`, [register the exact legacy paths](BACKEND_BINDINGS.md#preserve-a-trailing-slash),
then inspect the route table and regenerate the service. Run these commands from
the workspace root. Set `reviewed_plan_id` to the `planId` from the reviewed JSON plan before applying it.

```sh
srijika backend bindings apps/api --target go --json
srijika backend generate apps/api --generator go-postgres --json
srijika backend generate apps/api --generator go-postgres --apply "$reviewed_plan_id"
go test ./apps/api/...
```

The current starter calls `standard.WithAliases(mux, host, 404)`. It returns the
handler for the server. This mounts the ordinary operations once and checks the exact
method and template of a trailing slash alias before the mux can redirect requests
or treat that path as a subtree. An unexpected slash or nested path stays rejected.

For a workspace created before this option was available, merge the updated
`runtime/go-operations` and `runtime/go-http` sources from a fresh workspace into
your copy. In `apps/api/cmd/orders/router.go`, replace `standard.Register` or
`standard.Mount` and the surrounding `routing.Canonical(mux)` with a single call
to `standard.WithAliases`. Retain the existing fallback status and custom handlers.
Regenerating the service alone leaves these handwritten files unchanged.

For another router, collect `ops := service.Operations()`. Skip paths ending in
`/` in the normal registration loop and serve
`host.WithTrailingSlashes(routing.Canonical(mux), ops)`. Wrap the returned handler
with shared middleware so that it also covers aliases. The dispatcher checks the
original method, path, authentication, grants and operation policy on every request.
Only requests matching the declared aliases can take this path.

Mount any external handler that needs a final slash outside `routing.Canonical(mux)`.
That wrapper rejects unmatched slash paths. Keep the existing authentication and
authorization middleware around the external handler as well.

## Replace the router

With Chi, use `router.Router(a)` from `example.org/orders-chi/router` or call `router.Mount(mux, a)` on an existing Chi router. The [registration loop](../examples/go-chi/router/routes.go) translates the capture syntax for the router only.

```go
for _, op := range service.Operations() {
    mux.Method(op.Method, routing.Pattern(op.Path), a.Handler(op))
}
```

For a different router, register every method and convert `:id` to its parameter syntax. Pass the original operation to `a.Handler(op)` and preserve the request URL, query, headers, body and context. Wrap the router in `routing.Canonical` before any path normalization. Use `adapter.Reject(w, 404)` for unknown paths and `adapter.Reject(w, 405)` for unsupported methods.

The generated dispatcher matches each request again. It authenticates the caller and passes the declared method, path, resource, operation and policy to the Go hook. For example, `call.Path` is `/api/orders/:id` on a read. The concrete identifier is in `call.ID`. A grant for `GET /api/orders/:id` must leave `GET /api/orders` and `PATCH /api/orders/:id` denied. Evaluate these permissions in the policy so a router change preserves access decisions.

## Request limits and cancellation

- Send UTF-8 JSON with `Content-Type: application/json` on POST and PATCH. Keep GET and DELETE bodies empty. Invalid bodies return 400, unsupported media types 415 and bodies above 1 MiB 413, including chunked uploads.
- The adapter lowercases header names and joins repeated cookies with `; `. Duplicate authorization headers return 400. A denied operation returns 403. Successful deletes return 204 with an empty body.
- Both binaries accept `--port` (0–65535, default 0 for an available port), `--concurrency` (1–1024, default 32) and `--deadline-ms` (1–120000, default 5000). A full adapter returns 503 immediately. Each admitted request holds its slot through dispatch.
- A disconnect cancels the request context. A deadline also cancels it and returns 504 if the connection is open. Pass the context into database and network calls and check `ctx.Err()` in long-running work. Keep the original response writer or support `Unwrap() http.ResponseWriter` so the adapter can set a read deadline during uploads.
- The in-memory repository rolls back if it observes cancellation before commit. A lost response cannot tell the client whether a commit happened. Check the result before retrying a write. External side effects need separate recovery.
- SIGINT or SIGTERM stops new connections. The example servers allow the request deadline plus two seconds for outstanding work, then close any remaining connections.

## Verify both routers

From the repository root with Go 1.24 or newer on `PATH` and Chi v5.4.0 available, run the [shared test](../packages/developer-engine/test/backend-go-http.test.ts).

```sh
SRIJIKA_TEST_GO=1 pnpm --filter @srijika/developer-engine exec vitest run \
  --config vitest.config.ts test/backend-go-http.test.ts
```

Confirm both cases ran. The suite checks source ownership, then uses one generated client against both listeners. Test-only bindings exercise a read-only grant and cancellation during a write. The suite checks malformed requests, body limits, concurrent uploads, rollback on timeout or disconnect and graceful shutdown on Linux.
