# Generate a Go API client

Use a Go client to consume an API from a worker, command-line program or another service. The server can run in any supported language. Client generation reads public declarations or a saved [public contract](BACKEND_PUBLIC_API.md). The Go module uses only the standard library and requires Go 1.22 or later.

## Generate from a service

Use these commands from the parent of an Orders service named `shop`. For a version 2 workspace, select the workspace root containing `srijika.workspace.json`. A standalone API uses its own root. Pick the command that matches your source. The first reads a Rust service. The second reads an approved snapshot stored at `shop/approved.json`. An architecture-only service needs a snapshot.

```sh
srijika sdk generate shop --language go --target rust --json
srijika sdk generate shop --language go --contract approved.json --json
```

Read `directory` relative to `shop`. The revision contains `client.go`, `go.mod` and `contract.json`. Review the contract and copy the complete directory to a new location, such as `client`, beside your consumer. Keep each revision intact. A naming collision after conversion to exported identifiers stops generation and identifies the symbol to resolve.

## Use the client from a separate module

Assume a directory `shop` with the generated module at `shop/client`. In a new `shop/consumer` directory, run the following commands.

```sh
go mod init example.org/shop/consumer
go mod edit -replace example.org/srijika/client=../client
go mod edit -require example.org/srijika/client@v0.0.0
```

Save this example as `main.go` in the consumer. The example assumes a public list operation with a filterable `note` field and a service mounted at `/north`.

```go
package main

import (
    "context"
    "fmt"
    "net/http"
    "time"

    sdk "example.org/srijika/client"
)

func main() {
    transport := &http.Client{Timeout: 10 * time.Second}
    api, err := sdk.New("https://shop.example.org/north", transport)
    if err != nil {
        panic(err)
    }
    page, err := api.OrdersList(context.Background(), sdk.OrdersListQuery{
        Limit: sdk.Ptr(int64(10)), FilterNote: sdk.Ptr("Lunch & tea"),
    })
    if err != nil {
        panic(err)
    }
    fmt.Println(len(page.Data), page.Page.HasMore)
}
```

Run `go build .` to check the consumer offline. Before running it, select a real service URL and supply the required credentials in your transport. A transport implements `Do(*http.Request) (*http.Response, error)`. It can enforce request deadlines, redirect policy and current-user credentials. Passing `nil` selects `http.DefaultClient`. Configure authentication outside generated files. The SDK rejects URL credentials, queries and fragments in the base URL.

## Read, write and handle failures

- A resource named `orders` exposes methods only for enabled operations. `OrdersRead(ctx, id)` returns an `OrdersRow` and an error. Use hyphenated UUIDs. Row fields are pointers because a read policy may omit data. A nil field can mean missing or null.
- Send required create fields as values. To update a required field, use `sdk.Ptr(value)`. For nullable inputs use `sdk.Set(value)` to write a value, `sdk.Null[string]()` to clear nullable text or leave the field nil to omit it. Pass integer fields as `int32`. An empty update fails before dispatch.
- An action named `mark-ready` with a required boolean `sent` field generates `OrdersMarkReady(ctx, id, sdk.OrdersMarkReadyInput{Sent: true})`. Actions with no declared input shape use a string-keyed map. Delete returns only an error.
- Use `errors.As(err, &problem)` with `var problem *sdk.APIError` to inspect a mismatched HTTP status and its error message. A response body is limited to 16 MiB. Treat transport failures as indeterminate for writes.
- Compare the [contract against a previous release](BACKEND_PUBLIC_API.md#export-and-compare) before switching clients. Authentication and field access remain server responsibilities.

The [consumer test](../tests/fixtures/backend/sdk-consumer/orders_test.go) exercises a local HTTP server. To run it from the source checkout, use the following command.

```sh
SRIJIKA_TEST_GO=1 pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/sdk-native.test.ts
```
