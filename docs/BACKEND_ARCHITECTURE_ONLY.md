# Check an existing backend without changing its runtime

Run `srijika backend check [directory] --architecture-only [--json]` with a locally installed CLI. Omit the directory to check the current package. The check reads project files offline. It does not start your server, load application dependencies, run gateways, connect to a database or write project files. You can keep your HTTP library, ORM and authentication code.

For a new project, [create an architecture-only workspace](BACKEND_SELECTION.md#start-with-ownership-checks) in TypeScript, Rust or Go. For an existing project, run the checks in place.

## Start with one package

For example, a bare package at `services/health` can contain just `server.mjs`.

```js
import { createServer } from 'node:http';

createServer((_request, response) => response.end('ok')).listen(3000, '127.0.0.1');
```

From the workspace root, run the following command. The checker never opens port 3000.

```sh
srijika backend check services/health --architecture-only
```

The scan includes package-root scripts and sources under `src/` with extensions `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` or `.cjs`. Root scripts can import other root scripts. Local imports from within `src/` must stay inside `src/`. No resource file, Srijika runtime package, database setup or HTTP adapter is required.

## Adjust the backend line limit

The default is 28 meaningful lines per file. For example, an existing service might start at 80, split large handlers into private parts over time and then lower the limit. With a build that includes this option (after 0.14.0), save the following file as `srijika.rules.json` in the directory passed to `backend check`. In a service workspace put it inside the API application, beside its manifest.

```json
{ "version": 1, "maxMeaningfulLines": 80 }
```

Run `srijika backend check ./services/orders --architecture-only --target go` if the file is in `services/orders`. File ownership, import checks and scan limits stay active. The checker flags the first excess meaningful line, which is line 81 if the file contains no blank lines or comments. In a large Go module you can also [check a selection of packages](BACKEND_GO_ARCHITECTURE.md#adopt-one-package-at-a-time).

The same policy applies to JavaScript and TypeScript backend checks, Go, Rust, Python and managed resource declarations. It has no effect on a separate frontend or browser script budget. Each backend reads only its own file. The policy must fit in 4 KiB and contain exactly the two keys above. The limit must be an integer from 1 to 262144, the maximum number of bytes in a source file. Invalid settings stop the check. Remove the file to restore the default. Commit the policy and use the same checker version locally and in CI.

## Use existing libraries and local packages

A TypeScript or JavaScript configuration can search the entire source tree with `"paths": { "*": ["src/*"] }`. If that search finds no local source, the checker accepts Node built-ins and dependencies declared in the package manifest without installing them. A matching local file still goes through ownership checks. A missing named alias, a private target or a path outside the package still produces a diagnostic.

In another package, `services/orders`, the following `package.json` declares two external libraries and two ways to reach a local public entry. Substitute your own dependency names and versions. Architecture checks do not require a framework allowlist.

```json
{
  "name": "orders-service",
  "type": "module",
  "dependencies": { "nanoid": "5", "zod": "4" },
  "imports": { "#rules": "./src/shared/rules/index.ts" },
  "exports": { "./rules": "./src/shared/rules/index.ts" }
}
```

Save the shared rule in `src/shared/rules/index.ts`.

```ts
import { z } from 'zod';

export const note = z.string().trim().min(1);
```

In `src/features/orders/operations/create/handler.ts`, import the rule by its package alias.

```ts
import { nanoid } from 'nanoid';
import { note } from '#rules';

export function create(value: unknown) {
  return { id: nanoid(), note: note.parse(value) };
}
```

Changing `#rules` to `orders-service/rules` resolves through the package's own `exports`. Both paths lead to the same public entry. The same [ownership rules](BACKEND_ANALYZERS.md) apply to aliases, relative imports and re-exports.

## Check a mixed workspace

Run one check per backend package or native workspace. This keeps each package's source root and aliases separate. With [CLI 0.14.0](BACKEND_PATHS.md#install-from-npm), select [Rust architecture checks](BACKEND_RUST_ARCHITECTURE.md) explicitly with `--target rust` at a Cargo package or workspace root. Use [Go architecture checks](BACKEND_GO_ARCHITECTURE.md) with `--target go` at a module or workspace root. For an existing Python service, [select `--target python` explicitly](BACKEND_PYTHON_ARCHITECTURE.md) with a CLI build that includes the Python analyzer. Select `--target typescript` for JavaScript and TypeScript. Python (`.py`), Rust (`.rs`) and Go (`.go`) files within the JavaScript and TypeScript scan produce `backend/unsupported`.

```sh
srijika backend check services/health --architecture-only --json
srijika backend check services/orders --architecture-only --json
```

The JSON report identifies `mode` as `architecture-only`. Look in `files` for each path's owner and meaningful line count. In `dependencies`, the Orders example should have a local edge for `#rules` and external edges for `nanoid` and `zod`. Use `diagnostics` to locate a failure by code, file, line and column. A clean check exits with status 0. Diagnostics produce status 1.

## Fix a failing check

| Diagnostic             | What to change                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `backend/line-limit`   | Move a cohesive block into a private part. By default, the first excess line is the 29th meaningful line.                    |
| `backend/import`       | If Billing imports the private Orders handler, move reusable logic to a public shared entry.                                 |
| `backend/shared-cycle` | Break the runtime cycle or mark a genuinely type-only reference as such.                                                     |
| `backend/unresolved`   | Correct a missing local file or alias target.                                                                                |
| `backend/ambiguous`    | Narrow multiple possible local targets to one file.                                                                          |
| `backend/unsupported`  | For a computed reference such as `import(name)`, use explicit literal imports so the checker can trace the possible targets. |

## Know the limits

Prefer direct calls such as `require('./routes.cjs')` or literal imports. Indirect loaders such as `const load = require`, `(require)(path)`, `module['require'](path)` and `createRequire` from `node:module` can hide the file owner. The checker reports these forms as `backend/unsupported`, along with `require.resolve`, `module.require`, `import.meta.glob` and triple-slash path references. It inspects syntax and cannot follow arbitrary application functions.

A TypeScript entry at the project root can import a feature through its explicit public file, for example `src/features/orders/public.ts`. Export the intended actions there. Keep implementation files inside their feature. This entry does not grant sibling features access to private operations.

Select a nonempty package. The scan accepts up to 2,048 files, 256 KiB per source and 16 MiB of source in total. The checker reads direct `baseUrl` and `paths` from `tsconfig.json`, falling back to `jsconfig.json` if the TypeScript config is absent. Architecture-only mode rejects `extends`. Keep the alias settings local to the package.

The checker reads the package's root manifest and resolves `file:` and `link:` targets inside the source tree. A packed archive beside that manifest, such as `file:./srijika-cli.tgz`, counts as an external library. A nested `package.json` in `src/` creates a new alias scope and produces `backend/unsupported`. Select each package separately. Unused workspace dependencies can stay in the manifest. Imported `workspace:` or `portal:` dependencies and paths outside the package require explicit resolution before the check can pass. Keep type checking, dependency installation checks and application tests in your build.

For a managed API, run the [resource compiler](BACKEND_COMPILER.md) separately. Architecture-only mode does not validate resource schemas, create routes, enforce runtime permissions or verify migrations. A clean report establishes source boundaries for the analyzed files.
