# Optional context, build and test providers

A provider runs a reviewed operation on an explicit input snapshot. It cannot replace the project's required checks. Neither installation nor listing executes a provider. Read the [extension contract](EXTENSION-SDK.md) and [supported isolation boundary](EXTENSION-RUNTIME.md) before enabling execution.

## Try the inventory fixture

Create an empty project directory. Copy the [inventory fixture](../tests/fixtures/providers/inventory.mjs.in) into it as `inventory.mjs`, review the source and add `data/items.txt` with one item per line. Save this local registration as `srijika.providers.json`.

```json
{
  "version": 1,
  "project": "market",
  "providers": [
    {
      "manifest": {
        "protocol": 1,
        "id": "catalog",
        "version": "1.0.0",
        "permissions": ["read"],
        "capabilities": ["context", "build", "test"]
      },
      "mode": "trusted-js",
      "module": "inventory.mjs",
      "sources": ["data/items.txt"]
    }
  ]
}
```

```sh
srijika provider list
srijika provider catalog.context items
srijika provider catalog.build items
srijika provider catalog.test items
```

Each preview shows module digest, project revision, selected files with sizes and hashes, limits and a distinct plan ID. Inspect the files and module before approval. To run just the build, use `srijika provider catalog.build items --apply <reviewed-plan-id>`. Changing the subject, module, sources or project inputs invalidates the plan. Only use trusted single-file ESM in this mode. WebAssembly providers use `mode` of `wasm` and the runtime ABI. Unsupported hosts can preview but cannot invoke code.

## Provider contract

The public `@srijika/cli/extension-providers` entry exports `ProviderInput`, `ProviderOutput`, `readProviderInput` and `readProviderOutput` for the version 1 SDK. A provider reads a short subject and selected UTF-8 sources. Return an envelope with `status` of `ok` and one operation-specific `output`. Use `unsupported` or `failed` for a missing capability or error.

| Name              | Output                                                         | Interpretation                                                                                   |
| ----------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `catalog.context` | `{kind:'context',references:[{file:'data/items.txt',line:1}]}` | Only real lines from approved inputs, up to 32 references                                        |
| `catalog.build`   | `{kind:'build',outputs:[{name:'inventory',text:'…'}]}`         | The host validates up to eight named outputs and returns digests and lengths. No project writes. |
| `catalog.test`    | `{kind:'test',passed:2,failed:0,skipped:0}`                    | A failure, skip or absence of positive evidence cannot pass the operation.                       |

Each registration reserves its ID. Duplicate IDs and the built-in namespace are refused. Limit the registry to eight entries. Each provider can select up to eight files of 16 KiB each. Scripts receive no project path, credentials or ambient filesystem, network or process grant. Source inputs require declared read permission, allowed excerpts and matching parent and nested disclosure rules. Treat all source data as sensitive. This is an explicit data-sharing decision. Rejecting familiar credential patterns cannot identify every secret.

## Activate in one session

Run `srijika-mcp --stdio --project . --profile discover --groups providers`. Load the `providers` group with `srijika_load_tools` and refresh the tool list. `srijika_provider_list` returns operation names. `srijika_provider` accepts `name` and `subject` for preview. Remote callers cannot supply approval. Start a separate reviewed session with `--provider-approval <plan-id>` to allow `run: true` on that exact context request. A build or test additionally requires the host to enable `--provider-work`. Neither is part of the default profile. Close the session to revoke access.

Embedded hosts can import `projectProviders` from `@srijika/mcp-server`, preview a selection, then call `host.run(selection, { approval, readOnly, signal, permitted })`. Supply a revocable `permitted` callback. It can run multiple times. A plan stays usable in that session while authorized and current. Only successful builds can reuse a result, bounded to 16 entries per instance. `host.clear()` drops them. Context and tests always run again. The sample uses a 10 second deadline, 2 GiB address-space limit and 32 KiB response limit.

To disable the provider, close running sessions, remove its registration and remove the optional module only after checking other consumers. For a managed installation use the reviewed removal workflow. Project scripts, ordinary CLI checks and mandatory test definitions remain independent.

## Measurement

Run `SRIJIKA_PROVIDERS_BENCHMARK=1 pnpm exec vitest run tests/unit/project-providers.unit.test.ts`. On a supported Linux host the inventory fixture took 111 ms for a cold build and 44 ms for a verified repeat including fresh input checks. The response used 398 bytes. Discovery advertised 1,691 bytes of tool definitions before loading the group and 2,580 after activation in this fixture. These are byte counts for tool definitions, independent of model billing.
