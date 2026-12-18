# Serve Go Orders with Chi

This module replaces the router in the [standard Go server](../go-http/README.md). Both binaries use the same generated operations, policy, action and HTTP adapter. The [Chi dependency](go.mod) is local to this module.

## Switch routers

Complete [Prepare the service](../go-http/README.md#prepare-the-service) first. Stop the standard listener with Ctrl+C. Keep the first terminal open so `work` still points to the temporary workspace.

This optional router requires Go 1.24 or newer. The standard server still supports Go 1.22. The build uses the pinned Chi v5.4.0 module and its [checksums](go.sum). If it is missing from your Go cache, run the following with access to your configured Go proxy.

```sh
(cd "$work/go-chi" && GOWORK=off go mod download github.com/go-chi/chi/v5)
```

Add the router module to that workspace. Build and run from the same shell.

```sh
(
  cd "$work"
  export GOWORK="$work/go.work"
  go work use ./go-chi
  GOPROXY=off go build -mod=readonly -o "$work/chi" ./go-chi/cmd/chi
)
"$work/chi" --port 0 --concurrency 2 --deadline-ms 1000
```

Repeat [the same requests](../go-http/README.md#try-the-routes) against the new address. Each process has a separate store, so use the new order ID. Verify the same statuses and public fields, then stop the server with Ctrl+C.

See [Go HTTP adapters](../../docs/BACKEND_GO_HTTP.md#replace-the-router) to register another router and run the shared client checks.
