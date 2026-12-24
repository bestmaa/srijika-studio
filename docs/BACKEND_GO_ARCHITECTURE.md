# Check a Go backend

Run `srijika backend check [directory] --architecture-only --target go [--json]` with [CLI 0.20.0](BACKEND_PATHS.md#install-from-npm). The checker reads Go packages and manifests offline. It never invokes Go, downloads dependencies, runs `go generate` or starts the application. Keep your HTTP library and use `go test` separately to compile and exercise trusted code.

A root `go.work` or `go.mod` selects Go automatically when the root has neither `package.json` nor `Cargo.toml`. Use `--target go` explicitly in a mixed project. For other targets, see [architecture-only checks](BACKEND_ARCHITECTURE_ONLY.md#check-a-mixed-workspace).

To generate typed operations from a resource declaration, see [Generate a Go service](BACKEND_GO_SERVICE.md).

## Recheck changed Go packages

For repeated local checks with a complete workspace, opt into a private disk cache.

```sh
srijika backend check . --architecture-only --target go --incremental --json
```

The first run checks every active package. Edit a file in `shared/money` and run the same command again. If `features/orders` imports money and `cmd/api` imports orders, all three packages are rechecked. An independent package keeps its previous results, including any existing errors. The exit status covers the complete report. JSON adds `incremental.checkedPackages`, `incremental.reusedPackages` and `incremental.persistence`. A dot denotes the root package.

The checker still discovers and hashes all sources. It follows potential local imports, including missing targets, to handle new files, deletions, renames and overlapping modules. Package indexing, owner conflicts, graph limits and cycle checks stay global. Changes to the selected manifests, Go options or line policy invalidate the whole snapshot. Use the plain command in CI. A partial `--check-packages` run cannot establish which callers outside the selection are affected and cannot be combined with `--incremental`.

The private `.srijika-graph-cache` directory under `XDG_CACHE_HOME` or the home directory holds one `go-<project hash>.json` file per project. It contains file digests, relative paths, package and symbol names, source positions, import paths, graph edges and diagnostics. It omits full source files. Use a trusted private cache directory outside the checkout and exclude it from shared CI caches. Remove that project's snapshot to reset it, or omit the flag to bypass it. Missing or corrupt entries cause a full check. A restricted cache directory, invalid imports or a snapshot over 8 MiB can prevent saving. `unavailable` means this run could not store an updated snapshot.

## Adopt one package at a time

Use a CLI build whose help lists `--check-packages`. Version 0.14.0 only has the full check. In an existing Go service, start with one handler and its local dependencies. Keep the router, production database and current Go module paths. No resource declarations or generated files are needed for this check.

Add `checkPackages` to `srijika.go.json` beside the root `go.mod` or `go.work`. Keep any platform and build tag options you already use.

```json
{
  "version": 1,
  "checkPackages": ["cmd/api", "features/orders/...", "shared/money"]
}
```

- `cmd/api` selects the files in that directory. Use `.` for files directly at the checked root.
- `features/orders/...` includes that directory and its descendants. It skips unrelated trees such as `features/orders-archive`.
- Paths are relative to the checked directory, including the member prefix in a workspace. Use forward slashes and up to 128 distinct entries. Each entry must match active Go sources. Individual files, globs, ignored directories and parent traversal are unsupported.

```sh
srijika backend check . --architecture-only --target go --check-packages --json
```

The report lists the requested `checkPackages` and every checked file. Text output labels a partial check. Normal build selection, ownership, import, cycle, syntax and [line policy](BACKEND_ARCHITECTURE_ONLY.md#adjust-the-backend-line-limit) checks apply within the selected packages. Workspace manifests still participate in module resolution. If a local import remains unresolved, add its package directory and repeat. Run the full check to resolve overlapping module candidates. The checker cannot see incoming imports from omitted packages.

Expand the list as you migrate. Keep the full check and your regular Go tests in CI to cover callers outside the selection. Without `--check-packages`, the CLI always checks the full configured build. Editor diagnostics, impact analysis and generation also retain full scope.

```sh
srijika backend check . --architecture-only --target go
go test ./...
```

Run `go test ./...` inside each participating module when using a multi-module workspace.

## Split a handler into small files

Start in the repository root with the [development tools](DEVELOPMENT.md) and Go installed. The example uses Go 1.22 routing patterns and was tested on Go 1.26.8. Use one shell for the examples. They create a disposable project and keep Go dependency downloads off.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
export GOPROXY=off GOTOOLCHAIN=local GOWORK=off
work="$(mktemp -d)"
shop="$work/shop"
orders="$shop/features/orders"
quote="$orders/operations/quote"
mkdir -p "$quote" "$shop/shared/money"
printf 'module example.org/shop\n\ngo 1.22\n' > "$shop/go.mod"

cat > "$shop/main.go" <<'GO'
package main

import (
    "log"
    "net/http"
    "example.org/shop/features/orders"
)

func handler() http.Handler {
    mux := http.NewServeMux()
    mux.HandleFunc("GET /quote", orders.Quote)
    return mux
}

func main() {
    log.Fatal(http.ListenAndServe("127.0.0.1:3000", handler()))
}
GO
```

The main package registers `orders.Quote` at the public feature boundary. Keep the HTTP response in `handler.go`. Extract input validation into `quantity.go` in the **same package** so `quantity` stays unexported. Put the reusable conversion in the public `shared/money` package.

```sh
cat > "$orders/routes.go" <<'GO'
package orders

import (
    "net/http"
    "example.org/shop/features/orders/operations/quote"
)

func Quote(w http.ResponseWriter, r *http.Request) {
    quote.Handle(w, r)
}
GO
cat > "$quote/handler.go" <<'GO'
package quote

import (
    "fmt"
    "net/http"
    price "example.org/shop/shared/money"
)

func Handle(w http.ResponseWriter, r *http.Request) {
    n, ok := quantity(r)
    if !ok {
        http.Error(w, "Invalid quantity", http.StatusBadRequest)
        return
    }
    fmt.Fprintln(w, price.Cents(n * 3))
}
GO
cat > "$quote/quantity.go" <<'GO'
package quote

import (
    "net/http"
    "strconv"
)

func quantity(r *http.Request) (int, bool) {
    n, err := strconv.Atoi(r.URL.Query().Get("quantity"))
    return n, err == nil && n > 0 && n <= 100
}
GO
cat > "$shop/shared/money/money.go" <<'GO'
package money

func Cents(units int) int { return units * 100 }
GO
```

Test the route with `httptest`. A quantity of two at three units each should return 600 cents.

```sh
cat > "$shop/main_test.go" <<'GO'
package main

import (
    "net/http/httptest"
    "testing"
)

func TestQuote(t *testing.T) {
    w := httptest.NewRecorder()
    handler().ServeHTTP(w, httptest.NewRequest("GET", "/quote?quantity=2", nil))
    if w.Code != 200 || w.Body.String() != "600\n" {
        t.Fatal(w.Code, w.Body.String())
    }
}
GO
(cd "$shop" && go fmt ./... && go test ./...)
node "$cli" backend check "$shop" --architecture-only --target go --json
```

The JSON report lists each file's `package`, `owner` and `meaningfulLines`. The import of Quote produces one local dependency per active non-test file, including both `handler.go` and `quantity.go`. The Money import has the explicit alias `price`. An empty `diagnostics` array indicates a clean scan. Diagnostics include a file, line and column and cause exit status 1.

## Keep ownership clear

- The [default limit per handwritten file](BACKEND_ARCHITECTURE_ONLY.md#adjust-the-backend-line-limit) is **28 meaningful lines**. Blank lines and comment-only lines are free. Braces count. For example, a package declaration, a blank line and 27 one-line constants meet the limit. One more declaration triggers `backend/line-limit` on line 30.
- A feature's package at `features/<name>` or `src/features/<name>` is its entry for the application. Keep operations under `operations/<name>`. The parent feature may call its operation package. An unrelated feature or sibling operation cannot import that operation or its private helpers.
- A package at `shared/<name>` or `src/shared/<name>` exposes reusable functions across features. Keep nested packages private. Packages under `features` and `shared` must also respect Go's `internal` rule. For example, only code inside the `features/orders` tree can import `features/orders/internal/pricing`. The [ownership rules](BACKEND_ANALYZERS.md#keep-code-with-its-owner) may restrict that access further.
- An import alias changes the local spelling. Dot (`.`) and blank (`_`) imports also count as dependencies. Prefer distinct aliases when two local packages export the same name through dot imports.

Use one directory per owner. For example, placing parts of the same capability in both `shared/money` and `src/shared/money` makes the owner ambiguous. A workspace member named `src` with its own `go.mod` has a separate scope. For a module inside `shared/service`, a nested `features/orders` package still owns its private helpers.

Imports in `_test.go` files appear as `testOnly: true` in JSON. They still need access to the target package. They do not create production cycles. For example, an external test of `shared/b` can import `shared/a` even if `shared/a` uses `shared/b` at runtime.

## Check a replacement and a workspace

This offline example gives the router its own module. The local `replace` lets the shop consume the fixture with workspace mode off. The `go.work` file also lets you check both modules together.

```sh
router="$shop/router"
mkdir -p "$router"
printf 'module example.net/router\n\ngo 1.22\n' > "$router/go.mod"
cat >> "$shop/go.mod" <<'MOD'

require example.net/router v0.1.0
replace example.net/router => ./router
MOD
cat > "$router/router.go" <<'GO'
package router

import "net/http"

type Router map[string]http.HandlerFunc

func NewRouter() Router { return make(Router) }

func (r Router) Get(path string, handler http.HandlerFunc) { r[path] = handler }

func (r Router) ServeHTTP(w http.ResponseWriter, req *http.Request) {
    if h := r[req.URL.Path]; req.Method == "GET" && h != nil {
        h(w, req)
        return
    }
    http.NotFound(w, req)
}
GO
cat > "$work/go.work" <<'WORK'
go 1.22

use (
    ./shop
    ./shop/router
)
WORK

cat > "$shop/main.go" <<'GO'
package main

import (
    "log"
    "net/http"
    routes "example.net/router"
    "example.org/shop/features/orders"
)

func handler() http.Handler {
    mux := routes.NewRouter()
    mux.Get("/quote", orders.Quote)
    return mux
}

func main() {
    log.Fatal(http.ListenAndServe("127.0.0.1:3000", handler()))
}
GO
```

The handler and feature tests stay unchanged. Add a Linux-only test for the `pro` build and select the same sources in the workspace check.

```sh
cat > "$shop/pro_test.go" <<'GO'
//go:build pro && linux && amd64

package main

import (
    "net/http/httptest"
    "testing"
)

func TestMissingQuantity(t *testing.T) {
    w := httptest.NewRecorder()
    handler().ServeHTTP(w, httptest.NewRequest("GET", "/quote", nil))
    if w.Code != 400 {
        t.Fatal(w.Code)
    }
}
GO
cat > "$work/srijika.go.json" <<'JSON'
{"version":1,"os":"linux","arch":"amd64","tags":["pro"],"tests":true}
JSON
(cd "$router" && go fmt ./...)
(cd "$shop" && go fmt ./... && go test -tags pro ./...)
(cd "$work" && GOWORK="$work/go.work" go test -tags pro ./shop/... ./shop/router/...)
node "$cli" backend check "$work" --architecture-only --target go --json
```

You can also check `$shop` directly to test the `replace` rule on its own. The checker reads `go.work` in the directory you select. With no workspace file there, it reads `go.mod`. It follows listed members and local replacements inside the checked tree. Unlisted nested modules stay separate. Select the common workspace root for sibling modules. A workspace replacement takes precedence over the corresponding module replacement. Resolve conflicting targets explicitly.

The optional `srijika.go.json` belongs at the checked root. Only `version: 1` is required. Defaults are Linux, amd64, no extra tags and `tests: true`. The checker applies filename suffixes and build constraints, including `//go:build` and legacy `// +build`. The scan selects the OS and architecture tags, the `unix` tag where applicable and compatible OS tags such as `linux` for Android. Specify all additional tags for each deployment. Include `gc`, `cgo` or Go release tags explicitly when needed. Files importing `"C"` require `cgo`. Setting `tests: false` omits `_test.go` files. Enabling tests does not add a `test` build tag.

## Use an external router

To repeat the same exercise with Chi, use a separate module. This optional build requires Go 1.24 or newer. Cache `github.com/go-chi/chi/v5@v5.4.0` and its checksums before working offline. The architecture check itself needs neither the dependency nor the Go compiler.

```sh
chi="$work/chi"
mkdir -p "$chi"
cp -R "$shop/features" "$shop/shared" "$shop/main_test.go" "$shop/pro_test.go" "$work/srijika.go.json" "$chi/"
sed 's|example.net/router|github.com/go-chi/chi/v5|' "$shop/main.go" > "$chi/main.go"
(
  cd "$chi"
  go mod init example.org/shop
  go get github.com/go-chi/chi/v5@v5.4.0
  go test -tags pro ./...
)
node "$cli" backend check "$chi" --architecture-only --target go --json
```

The `routes` alias now points to an external dependency. The same checks still protect Orders and Money. No library-specific registration is needed.

## Diagnose a failed check

The checker applies Go's implicit semicolons after `true`, `false` and `nil`. For example, put `enabled = false` and `*saved = true` on separate lines or separate them with an explicit semicolon. Diagnostics refer to the original file, including CRLF line endings.

The checker accepts range loops with or without iteration variables, including `for range 40 { poll() }` in Go 1.22 and later. Use the Go compiler to check the operand type and the version selected in `go.mod`.

| Diagnostic             | What to check                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `backend/import`       | Use the feature or shared package entry. Check `internal` visibility and avoid importing a command package.          |
| `backend/ambiguous`    | Use distinct aliases. Check active package names, duplicate imports, overlapping modules and competing replacements. |
| `backend/unresolved`   | Verify the local package path, active build tags and non-test source files.                                          |
| `backend/go-cycle`     | Break the cycle between packages. The production graph excludes imports from `_test.go` files.                       |
| `backend/unsupported`  | Import a canonical package path such as `example.org/shop/shared/money` instead of a relative directory.             |
| `backend/shared-cycle` | If Money and Tax depend on each other, move their common logic into a third package.                                 |
| `backend/syntax`       | Correct the file at the reported position and rerun the compiler.                                                    |

The scan skips hidden and underscore-prefixed names, `vendor`, `testdata` and `node_modules`. Keep the checked tree within 128 module roots, 2,048 Go files, 256 KiB per Go source or manifest and 16 MiB total. The report allows up to 65,536 dependency edges and 65,536 imported names. Keep `srijika.go.json` within 128 KiB. Run the Go toolchain separately to check type errors, complete module version selection and external APIs.

For the repository regression tests, run the following from the checkout root.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-go-architecture.test.ts test/backend-go-syntax.test.ts test/backend-go-workspace.test.ts
```
