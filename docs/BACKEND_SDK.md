# Generate a native API client

A service and a client can use different languages. The CLI reads the
public resource contract once and generates source for a standalone
[Go module](BACKEND_SDK_GO.md), [Rust crate](BACKEND_SDK_RUST.md) or
Python module. The client does not require a running CLI. To consume the
same API from TypeScript or React, see [public export](BACKEND_PUBLIC_API.md).
For adding project tooling, see the separate [extension SDK](EXTENSION-SDK.md).

The native clients validate successful responses against the public contract.
Read policies can omit row fields. Present fields must match their declared types,
including the expected UUID, timestamp and integer formats.

## Choose the input

From a project with a single managed or hybrid service in `shop`, run any
of the following commands. The public client language is independent of
the service implementation.

```sh
srijika sdk generate shop --language go --json
srijika sdk generate shop --language rust --json
srijika sdk generate shop --language python --json
```

To select a backend profile for a standalone API with several sets of
bindings, add `--target go`, `--target rust`, `--target python` or
`--target typescript`. For an approved version 1 public snapshot, use
`--contract` instead. The snapshot path is relative to the selected folder.
A source-only project can use a snapshot without adopting managed resources.

```sh
srijika sdk generate shop --language python --contract approved/contract.json --json
```

The result contains a revision, the directory relative to `shop` and the
files to copy. Take the entire `.srijika/generated/sdk/<revision>` directory.
The snapshot must describe canonical public routes. Generation excludes
private fields when reading resource declarations. Review imported snapshots
as public data before sharing them. The CLI never infers which fields a
third party intended to keep private.

## Use a Python client

Python 3.11 and later can run the generated module with the standard library.
Copy `srijika_client.py` next to this example. It assumes the Orders starter
is running locally with an editor credential supplied by its operator.

```python
from os import environ
from srijika_client import ApiError, Client

api = Client("http://127.0.0.1:3000",
             headers={"Authorization": "Bearer " + environ["SRIJIKA_EDITOR_TOKEN"]})
try:
    saved = api.orders_create({"note": "Lunch"})["data"]
    print(api.orders_read(saved["id"]))
    print(api.orders_list({"limit": 10, "filter.note": "Lunch"}))
except ApiError as error:
    print(error.status)
```

Use HTTPS for deployed services. A base URL may include a path prefix.
Leave query strings and fragments out of the base URL, including empty ones.
For another HTTP library, pass a synchronous `transport` callback taking
the method, complete URL, headers and optional JSON bytes. Return the
integer status and raw response bytes. The default transport has a 30-second
timeout and does not follow redirects. The generated annotations describe
the public fields, query options and results. Treat server responses as
untrusted data when performing additional application-specific checks.

Resource names and operation names form methods such as `orders_list` and
`orders_cancel`. A record ID comes first for item operations. The second
argument to an action is its input dictionary. A successful delete returns
`None`. Only enabled operations are emitted. Conflicting method names
stop generation.

## Check before replacing a client

Keep the last released public contract outside generated output. Use
[workspace contract verification](WORKSPACE-SERVICES.md) for registered
consumers. In a standalone API, use `srijika backend export` with
`--previous` and the approved file. Compile downstream consumers, exercise
authorization and test successful and failing requests. A source snapshot
does not verify a live deployment.
