# Trace a React library upgrade

Run these commands against a Srijika React project containing `package.json` and
`srijika.config.json`. The [venue example](../examples/react-libraries) imports a
map component and its handle type. Start at the repository root with the built CLI.

```sh
node packages/cli/dist/cli.mjs library graph examples/react-libraries --package @example/venue-map
node packages/cli/dist/cli.mjs library impact examples/react-libraries --package @example/venue-map --json
node packages/cli/dist/cli.mjs library context examples/react-libraries --package @example/venue-map --tokens 500 --json
```

The graph finds `IndoorMap` and `MapHandle` in `Venue.ui.tsx` and a type import in
`useVenue.ts`. Both files belong to `src/features/venue`. The connector consumes
both, then `src/main.tsx` consumes the connector. This is why a map upgrade can
affect the application entry even though the entry only imports the connector.

## Choose the report

| Command                                                                    | Question it answers                                                          |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `srijika library graph [directory] [--package name] [--json]`              | Which imports, exports and local dependency edges lead to these consumers?   |
| `srijika library impact [directory] --package name [--json]`               | Which direct consumers, downstream files, owners and tests should I inspect? |
| `srijika library context [directory] --package name [--tokens N] [--json]` | Which selected references and consumers fit in a small JSON response?        |
| `srijika library types [directory] [--json]`                               | Does the project type-check with the declarations installed here?            |

The directory defaults to the current folder. A package root selects all its
subpaths. For example, `--package radix-ui` includes `radix-ui/toggle` and
excludes `radix-ui-extra`. A subpath selects just that module. Omitting
`--package` on `graph` lists all visible package bindings. An unused package
returns empty lists.

The graph reports the original export, its local name, type-only status and
source location. Lines and columns start at one. Start and end offsets use
zero-based UTF-16 units with the end excluded. Namespace imports and literal
dynamic loads use `*` for a whole module. Each reachable file appears once in
`consumers`. Its `distance` counts local import hops and `via` names a predecessor
on a shortest path. `edges` retains alternate paths, re-exports and cycles.
An owner is a project-relative feature, slot, part or shared folder, or `null`
outside those boundaries.

## Check a proposed upgrade

1. Run `impact` before changing the dependency. Review the listed owners and
   test files. The report labels the result `potential` and `typeCheck: "not-run"`.
2. Install the candidate version in a review branch. Run `srijika library types`
   and `srijika check --all` in the app. Review any changed props, refs and
   callback signatures alongside the ownership and preview results.
3. Run the affected tests and exercise runtime behavior, including event
   cleanup. If there are gaps or no recorded test consumers, run the broader
   project suite. Static imports cannot establish runtime compatibility.

The scanner reads static imports, type references, re-exports and literal
`import()` and `require()` calls. It uses local TypeScript paths and relative
resolution without executing a dependency. It does not read installed library
implementations, compare two package versions or infer individual namespace
member uses. Tests are identified by reachable test files and standard test
folders. Runtime-only relationships and tests with no import path can be missed.

## Read compact context

Context always emits compact JSON. Each `imports` row contains module,
export, local name, `type` or `value`, file, line, column and owner. Each
`dependents` row contains file, owner, predecessor and a test flag.
`omitted` counts rows excluded by the budget. Direct bindings come first.
Increase the budget or select an exact subpath to narrow the result.

The default budget is 1,500 estimated tokens. Valid limits are 1–24,000.
The estimate divides UTF-8 bytes by three, rounding up, including the estimate
itself and the CLI newline. A request too small for the first available binding
reports the minimum and a suggested retry. These are size estimates, independent
of any model tokenizer or billing data.

In the venue example, the two commands below measured 1,782 bytes for the
focused graph and 755 bytes for compact context, a 57.6% reduction with zero
omitted rows. The compact format leaves out full edge and offset details.
Results vary with file names and project structure.

```sh
srijika library graph examples/react-libraries --package @example/venue-map --json | wc -c
srijika library context examples/react-libraries --package @example/venue-map --tokens 1500 --json | wc -c
```

## Coverage and privacy

The three dependency reports include identifiers and relative paths. They omit
prop values, source snippets and callback bodies. Project and enclosing workspace
disclosure rules apply. Review `gaps` for withheld data, computed imports and
unresolved or ambiguous local edges. These counts cover the scan and can include
unrelated files. A zero count cannot prove that a runtime relationship exists.

The scan skips dependency and build directories, declaration files and nested
Srijika projects. It rejects source symlinks and withholds multiply linked
sources. Limits are 4,096 files, 32,768 directory entries, 4 MiB per source,
24 MiB in aggregate, 32,768 module references and 32,768 selected bindings.
Use the app directory in a multi-app repository. The normal project alias
rules apply, including the requirement to declare paths directly in the
app's root TypeScript configuration.
