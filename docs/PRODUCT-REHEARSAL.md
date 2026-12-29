# Rehearse a restaurant and an offline game

This walkthrough starts in an empty directory. It exercises two generated products, checks their behavior in a browser and deliberately breaks a file in each. It also compares compact context against a fresh process. Run it on disposable projects with fresh local accounts.

## Create both projects

Use Node.js 24, pnpm 11 and the CLI you want to check. In each shell, set `CLI` to the absolute path of the built CLI entry point. The static file server example uses Python 3. Keep the preview files outside the generated projects.

```sh
mkdir rehearsal
cd rehearsal
node "$CLI" create bistro --blueprint restaurant --json > bistro-plan.json
node "$CLI" create coast --blueprint game --json > coast-plan.json
```

Inspect the destinations, owners, selected modules and verification steps. Neither destination should exist yet. After review, pass the outer plan ID from each preview to the matching command.

```sh
BISTRO_PLAN=$(node -p "require('./bistro-plan.json').planId")
node "$CLI" create bistro --blueprint restaurant --apply "$BISTRO_PLAN" --json
COAST_PLAN=$(node -p "require('./coast-plan.json').planId")
node "$CLI" create coast --blueprint game --apply "$COAST_PLAN" --json
cd bistro
pnpm install --ignore-scripts
pnpm --filter api test:product
node "$CLI" workspace check . --strict --json
cd ../coast
node "$CLI" check . --json
node "$CLI" game check --json
node --test
cd ..
```

Use a compatible CLI package for the generated API dependency. A published installation can use the generated pin. For an unpublished build, temporarily set the workspace override for `@srijika/cli` to a local link to the matching built package before installing dependencies. Verify the resolved path in `apps/api/node_modules`. Keep that override in place through package manager commands to avoid a dependency refresh.

## Compare repeated reads

Run this before starting development servers. Each command uses the project root. Use the workspace root for bistro, including the `apps/api` prefix in the selector. A direct lookup from the nested API directory can fail because the workspace owns the graph.

In a shell at the rehearsal root, set the variables for one row at a time.

| Project | Selector                                             |
| ------- | ---------------------------------------------------- |
| bistro  | file:apps/api/src/features/orders/orders.resource.ts |
| coast   | file:public/src/features/trail/rules.js              |

```sh
project=bistro
selector=file:apps/api/src/features/orders/orders.resource.ts
time node "$CLI" context "$selector" --project "$project" --compact-v2 --cache off --no-record > clean.json
node "$CLI" live serve --project "$project"
```

After the service reports readiness, use another shell in the same directory with the same CLI, project and selector variables. Start a fresh client process for each read. Keep the first result separate. Compare every answer, including the revision, with the clean page.

```sh
for n in 0 1 2 3
do
  time node "$CLI" live read "$selector" --project "$project" --require-live > "read-$n.json"
  cmp clean.json "read-$n.json" || exit 1
done
node "$CLI" live stop --project "$project"
time node "$CLI" context "$selector" --project "$project" --compact-v2 --cache off --no-record > reference.json
cmp clean.json reference.json
wc -c clean.json
```

Repeat for coast with the second selector. Only stop the service you started for the rehearsal.

## Try the restaurant

The generated API test sets up a temporary SQLite database. It creates an owner and a reader, checks guest and reader denials with HTTP 403, and confirms the reader sees the saved result after the owner serves a ticket. For a separate browser run, preview setup in the generated API directory.

```sh
cd bistro/apps/api
node "$CLI" backend setup . --json
```

Review the schema changes. Set `PLAN_ID` to the returned plan ID, then start the API on a free loopback port.

```sh
node "$CLI" backend setup . --apply "$PLAN_ID" --json
HOST=127.0.0.1 node "$CLI" backend serve . --port 43101
```

In a separate shell from the rehearsal root, start the admin server. Change both port references together if needed.

```sh
cd bistro/apps/admin
API_ORIGIN=http://127.0.0.1:43101 node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port 43102
```

1. Open http://127.0.0.1:43102/admin/product/orders in a fresh browser profile. A guest should see the sign-in prompt with no **Add order** button.
2. Open `/admin`, use the one-time setup code in `bistro/apps/api/.srijika/owner-setup.txt` and create a fresh owner. Continue to sign in. Keep the password and recovery code out of reports.
3. Return to `/admin/product/orders`. Enter **Margherita pizza** and **Table 7**, add the order and confirm its status is **New**.
4. Select **Mark served**. Reload and confirm the status remains **served**. Stop both servers.

## Play the game

From the rehearsal root, serve the local renderer on a third loopback port. It needs no engine download.

```sh
cd coast
python3 -m http.server 43103 --bind 127.0.0.1 --directory public
```

Open http://127.0.0.1:43103/ in a fresh profile. Only Harbor should be available. Press Right against the wall and confirm zero moves. Click Up once and restart to reset the counter. Use the keyboard for the first solution and the on-screen controls for the second.

| Board  | Moves                                                      | Expected result                                                                                  |
| ------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| harbor | Up, Right, Right, Right, Right, Down                       | Summit opens. Reload and select summit to check the saved unlock.                                |
| summit | Down, Down, Up, Up, Right, Right, Right, Right, Down, Down | The key opens the door, objectives are collected in order and the status reads “Trail complete!” |

Stop the server. In `coast`, save a copy of the original manifest and preview two generated boards.

```sh
cp public/levels.json ../levels-before.json
node "$CLI" game generate dawn --count 2 --seed tide --json
```

After review, set `BATCH_ID` to the returned plan ID. Try a different seed with that ID. Expect exit 1 and an unchanged manifest.

```sh
node "$CLI" game generate dawn --count 2 --seed salt --apply "$BATCH_ID" --json
cmp public/levels.json ../levels-before.json
```

Apply the reviewed seed and ID. Check all four boards, then preview undo.

```sh
node "$CLI" game generate dawn --count 2 --seed tide --apply "$BATCH_ID" --json
node "$CLI" game check --json
node --test
node "$CLI" game undo --json
```

Review the undo plan and set `UNDO_ID` to its own plan ID. Verify that the original manifest is restored byte for byte.

```sh
node "$CLI" game undo --apply "$UNDO_ID" --json
cmp public/levels.json ../levels-before.json
node "$CLI" check . --json
```

## Check recovery from edits

Keep exact backup copies outside each checkout. Perform these edits separately and restore each file before continuing.

| Intentional edit                                                                                   | Failure to check                                                                 | Recovery                                                                                  |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Append the line `const reviewMarker: string = 2;` to bistro/apps/admin/app/product/orders/page.tsx | Strict workspace check exits 1 and reports TS2322 in the admin TypeScript layer. | Restore the page and run the same strict check. All seven layers pass.                    |
| Replace coast/public/assets/harbor.json with one opening brace                                     | Browser check exits 1 and reports an invalid JSON asset.                         | Restore the palette and rerun the check. Its JSON matches the original successful result. |

## Observations from one staging run

The Linux rehearsal used Node.js 24.19.0, pnpm 11.18.0 and Chromium 151.0.7922.34. The development CLI still reported 0.25.0. These results describe that staged build. They do not establish installation or publication of a later release.

The first offline install lacked cached metadata for the generated CLI pin. A temporary local override let the install complete offline. Removing the override too early caused a subsequent package manager command to download one package. The measured API test below used the verified local link and direct Node test invocation. The generated workflow passed with both installations. No external provider, payment service or account was needed.

| Step                                      | Restaurant |     Game |
| ----------------------------------------- | ---------: | -------: |
| Preview                                   |     502 ms |   595 ms |
| Approved creation                         |   4,284 ms | 1,112 ms |
| Strict workspace or browser check         |   6,318 ms |   759 ms |
| Generated tests                           |   5,056 ms |   115 ms |
| Browser journey including browser launch  |  12,472 ms | 1,313 ms |
| Failed check after intentional edit       |   7,044 ms |   673 ms |
| Successful check after restoring the file |   7,371 ms |   665 ms |

Both browser journeys completed without page errors. The strict check covered workspace boundaries, API architecture and contracts, both TypeScript projects and both product policies. The browser check covered 17 source modules and 15 product policy files. The two original board solutions took six and ten moves. Search visited 28 states in 696 ms including CLI startup. The extended campaign passed four tests. Undo restored the original manifest bytes and browser report.

| Context           | First clean | First live | Three further live reads | Live median | Final clean | Payload bytes | Estimated tokens |
| ----------------- | ----------: | ---------: | ------------------------ | ----------: | ----------: | ------------: | ---------------: |
| Restaurant orders |    1,139 ms |     611 ms | 668, 601, 559 ms         |      601 ms |    1,196 ms |           921 |              307 |
| Game movement     |      737 ms |     248 ms | 188, 154, 173 ms         |      173 ms |      759 ms |           803 |              268 |

All compact results matched their clean references. Times include client startup and exclude service startup. A clean read disables the application cache. The operating system may still retain file data. The payload sizes exclude one terminal newline, so the files measured 922 and 804 bytes. The [usage estimate](USAGE.md) rounds payload bytes divided by three up to the next integer. Provider token counts and costs were unavailable. These observations are individual local timings, without a speed guarantee or release threshold.

## Check the installed 0.31.0 candidate

A second Linux run installed all four local 0.31.0 npm archives in one empty prefix. It used the installed CLI with a separate private state directory, an empty destination per project and the [reviewed runner](WORK-RUNNER.md). The two goals contained only `version: 1`, `project: "new"`, the matching blueprint and `mode: "balanced"`. The timer started at command launch after preview and stopped when the command exited. The second invocation used the same plan ID with unchanged files.

| Blueprint  | First approved run | Repeated run | Estimated task tokens, first / repeat | Full static checks |
| ---------- | -----------------: | -----------: | ------------------------------------: | -----------------: |
| game       |            1.652 s |      0.542 s |                                89 / 0 |                  2 |
| restaurant |            5.467 s |      1.265 s |                               108 / 0 |                  8 |

These are single observations. The second command validated the revision and reused completed handoffs. It did not create another copy. The token column counts task descriptions, separate from the compact source payloads above. Neither run called a model. The timings exclude dependency installation and application tests.

After timing, both game tests and route checks passed. In the restaurant checkout an override pinned the installed CLI archive before dependency installation. The local product test, API build, admin type checks and all seven strict workspace layers passed. Use a fresh destination and private state to repeat the cold run.
