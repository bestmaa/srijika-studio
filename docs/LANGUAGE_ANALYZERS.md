# Add language facts and architecture rules

The extension SDK can inspect source from an additional language without
changing Srijika's native language checks. Use @srijika/cli/extension for
the provider contract and @srijika/cli/language-analysis for the local
host and its revision-bound ProjectLanguageIndex. Creating an index has
no effect until a host selects and authorizes providers and roots.

## Implement a minimal analyzer

A version 1 analyze request contains a single language-source input with
the language, project-relative file, source text and its source revision.
Return language-facts with the same file and revision. Declare the
owner path as a stable owner kind followed by its owner names, for
example feature/catalog or part/catalog/editor/row. The host resolves the
authoritative owner from the project architecture configuration.

```ts
import { defineExtension, readLanguageSource, type LanguageFacts } from '@srijika/cli/extension';

export const extension = defineExtension(
  {
    protocol: 1,
    id: 'panel-language',
    version: '1.0.0',
    capabilities: ['analyze'],
    permissions: ['read'],
  },
  (request) => {
    const { file, source, sourceRevision } = readLanguageSource(request);
    const line = source.split('\n')[0] ?? '';
    const name = /^fn ([a-z][a-z0-9]*)$/.exec(line)?.[1];
    const facts: LanguageFacts = {
      kind: 'language-facts',
      version: 1,
      file,
      sourceRevision,
      owner: 'feature/catalog',
      framework: 'panels',
      symbols: name
        ? [
            {
              name,
              kind: 'function',
              location: { file, line: 1, column: 4, endLine: 1, endColumn: 4 + name.length },
            },
          ]
        : [],
      imports: [],
      unsupported: name
        ? []
        : [{ code: 'unsupported-syntax', location: { file, line: 1, column: 1 } }],
    };
    return { status: 'ok', output: facts };
  },
);
```

This minimal example handles a fixture file at
src/features/catalog/main.panel with one fn declaration. Extend it to
emit all recognized declarations and advisory diagnostics. Symbol and
import spans use one-based UTF-16 positions and exclusive ends. A symbol
span must contain that exact name. A version 1 import span must contain
the exact project-relative target path. Unknown aliases or dynamic imports
should produce an unsupported finding. The host rejects malformed,
cross-file or stale locations before adding graph facts.

## Activate a provider and a framework rule

```ts
import { ProjectLanguageIndex } from '@srijika/cli/language-analysis';
import { extension } from './panel-extension.js';

const index = new ProjectLanguageIndex();
const report = await index.analyze(projectRoot, {
  project: 'catalog',
  roots: ['src/features/catalog'],
  providers: [
    {
      manifest: extension.manifest,
      implementationRevision: reviewedAnalyzerSha256,
      language: 'panel',
      suffixes: ['.panel'],
      inspect: extension.handle,
    },
  ],
  authorize: ({ extension, file }) =>
    extension === 'panel-language' && file.startsWith('src/features/catalog/'),
  rules: [{ framework: 'panels', ownerKinds: ['feature'], maxLines: 100 }],
});
```

Provide a SHA-256 digest of the reviewed analyzer implementation and
update it when the implementation changes. A host can use the
extension-runtime SDK to call runExtension in the inspect callback after
reviewing the provider and request. Keep the execution callback
source-only. A process-bound provider receives the request rather than
ambient access to the checkout.

Srijika verifies each file before transferring its source and rechecks
permissions before using the reply. Parent and local disclosure rules
apply. Keep providers away from private content and restrict them to
reviewed source roots. The source-only contract accepts at most 512
matched files, 128 KiB per file and 8 MiB of selected source in aggregate.
A file can contribute up to 128 symbols, 128 imports and 32 unsupported
spans. Namespaced graph nodes and edges coexist with the native project
graph. An unresolved fact contributes uncertainty.

Use maxLines globally or specify a lower limit for a recognized
framework. Line limits count physical source lines and omit the empty
terminal line following a final newline. Rules can also restrict
frameworks to selected Feature, Slot, Part or Shared owner kinds.
The standard path classifier verifies owner declarations. Generic
imports cannot cross private Feature, Slot or Part boundaries. Public
Shared index entries are supported. Native framework entry, ownership,
role and runtime rules continue to run independently. Consult
[Feature, Slot and Part architecture](FEATURE_SLOT_PART_ARCHITECTURE.md)
when selecting roots and rule scopes.

An existing index can reuse approved facts only when the implementation,
source bytes, policy and project scope remain current. Use mode: 'full'
to re-run the providers for all selected files. Dropping the index clears
the in-memory cache. Remove a provider or its rule from the host's options
to disable it.

## Reproduce the comparison

```sh
SRIJIKA_LANGUAGE_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/language-analysis.unit.test.ts
```

The test installs a synthetic panel analyzer outside the analyzed
workspace. It exercises approval, native diagnostics, ownership,
framework rules, stale facts, unsupported syntax and checked spans.
It also runs the analyzer through the isolated process boundary where
the host supports it.

On Node.js 22.23.4 under WSL2 on a Ryzen 7 8700G, the 122-file fixture
reused 121 analyses after one edit. The incremental run took 338 ms
and the complete run took 364 ms. Both produced the same 245 edges,
three additional diagnostics and the same native diagnostics.
Between 5 ms samples and the final heap reading, the observed JavaScript
heap maximum was about 78.9 MiB in either run. These are whole-process
samples. Garbage collection affects endpoint deltas and the sampling
interval can miss short peaks.
