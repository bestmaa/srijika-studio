# Focused search for a task

Start with a task goal to find relevant project files, ownership, contracts,
callers and tests. Focused search reads the saved project graph. Run tests
separately to verify the change.

```sh
srijika focus 'Update the refund form and check who calls it' --tokens 900
srijika focus 'Find the cart checkout contract' --project ./shop --app storefront
```

In MCP, use `srijika_focus` and read `structuredContent.result`.

```json
{ "goal": "Update the refund form and check who calls it", "tokens": 900 }
```

Choose a registered `--app <id>` or `--app ./<relative-root>` when needed.
Use `--target typescript|go|rust|python` to select the analyzer for a backend.
The corresponding MCP fields are `app` and `target`.

## Read the compact results

Search uses BM25 to compare the goal with visible graph IDs, labels, file
paths, owners and node kinds. It splits camel-case names and path segments,
normalizes Unicode, and follows callers and dependencies from the highest
ranking matches. Caller traversal can surface a test whose name has no words
in common with the goal. Results use stable graph IDs to break ranking ties.
When no visible entry matches, `items` is empty.

Each row has these nine fields.

```text
[id, kind, file, line, column, owner, relation, origin, distance]
```

- A null ID means `file/` followed by the file path. Lines and columns are
  source locations from the graph.
- `owner` identifies the closest indexed feature, resource, app or directory.
- `match` identifies a direct search match. Its origin is null and its
  distance is zero.
- `caller` follows edges from the starting match to consumers. `uses` follows
  edges from the starting match to dependencies. `origin` names that starting
  match and `distance` counts the edges in the path.

## Fit the response to a budget

The default budget is 1,500 estimated tokens and 40 rows. Set `--tokens` to
256–16,384 or `--limit` to 1–100. The packer balances relevance with variety
across owners, files, contracts, tests and other relationship types. It can
skip an expensive row and return smaller relevant rows in the same budget.

- `budget.estimatedTokens` is the serialized result's UTF-8 byte count divided
  by three and rounded up, including the budget and omission fields. The
  CLI newline and MCP envelope are outside the budget. Actual token counts
  depend on the tokenizer consuming the result.
- `coverage` compares returned and candidate counts for distinct owners,
  contracts and tests in the search.
- `omitted.budget` counts candidates skipped for size. `omitted.limit` counts
  candidates still available when the row limit was reached. Together with
  the returned row count they sum to `total`.
- `omitted.withheld` counts graph records dropped by disclosure rules. A
  backend analyzer can also mark `restricted` when only its filtered graph is
  available. `traversalLimited` indicates that graph expansion reached its
  seed, depth or edge bound. Candidate counts only cover the resulting scope.

Repeat the goal with a larger budget or limit to recover omitted rows.

## Read details for one item

Repeat the same goal and project selection, supply the row's decoded ID using
`--expand`, and use its search `revision`. In MCP the same fields are `expand`
and `revision`. A changed graph, goal or disclosure policy requires a new
search.

```sh
srijika focus 'Find the cart checkout contract' --project ./shop --app storefront \
  --layer 2 --expand file/src/checkout.ts --revision "$FOCUS_REVISION"
```

- Layer 2 gives the relationship path, direction, and ownership for each hop.
  A direct match gives its indexed owner.
- Layer 3 gives verified edge evidence when available under the current
  disclosure policy. Only a caller or dependency path can supply excerpts.
- Layer 4 walks dependencies and callers from the selected item. If it returns
  `nextOffset`, repeat the expansion with `--offset` or `offset` set to that
  value. Its default is 10 rows and its limit is 40.

The same token budget applies to each layer. Use a larger budget if a detail
response exceeds the cap.
