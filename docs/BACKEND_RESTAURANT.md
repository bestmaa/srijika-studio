# Rehearse a restaurant shift on three backends

Use this staging exercise to check a runtime change while a ticket is open. A waiter places the order on TypeScript with Hono. A cook marks it ready on Rust. A cashier settles it on Go. Restart Go and switch back to Hono with the original menu, receipts and signed-in API sessions.

The [public restaurant fixture](https://github.com/bestmaa/srijika-studio/tree/main/examples/restaurant-pilot) uses one synthetic dish, random account credentials and a disposable PostgreSQL cluster. All prices are integer cents. No actual payment is collected.

To test an existing Hono application with Python and switch back, follow the [Python restaurant rehearsal](BACKEND_PYTHON_RESTAURANT.md). It uses the same menu, ledger and staff permissions.

## Run the pilot

From a source checkout on Linux, use the repository Node and pnpm versions, a C compiler, Rust with Cargo, Go, Chromium and local PostgreSQL server tools including `initdb`, `pg_ctl` and `pg_dump`. Run as a non-root user with loopback access. The recorded run used Node 22.23.4, Rust 1.97.1, Go 1.26.8 and PostgreSQL 18.6.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"
pnpm test:restaurant
```

The command builds the CLI, three service executables or entry points, one [static admin](BACKEND_STATIC_ADMIN.md) and a separate TypeScript staff page. It checks that all OpenAPI exports match, exports the client once and serves both frontends from the same loopback origin. A local test proxy switches the API upstream. The first deployment sets up the owner using the generated installation code and creates the three staff accounts through the account and role APIs.

The test starts and stops the servers itself. It prints a new `test-results/restaurant-*` folder with browser screenshots grouped by runtime. It removes the temporary database and credentials on exit. The command accepts no business database URL. Keep the separate `workflow.sql` fixture inside this disposable setup. It installs triggers, grants and test data after the shared migration.

## Follow a ticket

| Screen  | What the operator does                                                               | What the server permits                                        |
| ------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Waiter  | Choose two portions of lemon rice at $12.50 each and send the ticket to the kitchen. | List meals and tabs, open a tab with a unique request key.     |
| Kitchen | Find the ticket number and select **Mark ready**.                                    | List meals and tabs, add one preparation for a placed tab.     |
| Cashier | Select **Collect $25.00** and match the receipt number.                              | List meals, tabs and receipts, settle a ready tab once.        |
| Owner   | Open **Resources** and compare Meals, Tabs, Receipts and Movements.                  | Inspect all five restaurant resources, including Preparations. |

![Waiter reviewing the two-portion total](images/restaurant-waiter.png)

The staff page uses the generated SDK at `/staff/client.mjs`. The station picker selects the controls to display. Server grants decide whether each request succeeds. In Chromium, the waiter encounters **Access denied** at `/admin`. The pilot also checks each staff account against the admin API, forbidden writes and individual record reads. Listing meals does not grant access to the individual meal route.

![Kitchen queue on a phone](images/restaurant-kitchen.png)

Each ticket records the current menu price when opened. The [database rules](https://github.com/bestmaa/srijika-studio/blob/main/examples/restaurant-pilot/workflow.sql) advance a tab through `placed`, `ready` and `paid`. Settlement writes a receipt, debits stock and appends one movement in the same transaction. The caller cannot supply a price, payment state or stock adjustment.

![Cashier matching the receipt and remaining stock](images/restaurant-cashier.png)

## Check the results

Each of the first three deployments completes one API order and one browser order. A seventh order crosses all three runtimes. Compare your terminal output with the observed cumulative figures below.

| Stage             | Transferred ticket | Paid receipts | Total in cents | Portions left |
| ----------------- | ------------------ | ------------: | -------------: | ------------: |
| Hono              | Placed             |             2 |          5,000 |            20 |
| Rust              | Ready              |             4 |         10,000 |            16 |
| Go                | Paid               |             7 |         17,500 |            10 |
| Go after restart  | Paid               |             7 |         17,500 |            10 |
| Hono after return | Paid               |             7 |         17,500 |            10 |

![Owner checking negative stock movements in Srijika Studio](images/restaurant-admin.png)

The run compares table counts and content digests at each switch and verifies the schema and migration checksums. Every paid ticket must match its kitchen record, receipt ID, saved price and movement. Seven sales of two portions each account for 14 of the original 24 portions.

- Replaying a request key or trying to collect before preparation returns HTTP 409. In a race, one preparation or receipt succeeds with 201 and its competitor gets 409.
- A test trigger deliberately fails after the movement insert. A sequence proves that execution reached the trigger. Digests of all five business tables must remain unchanged. The same tab can then be settled.
- A separate PostgreSQL test races two 16-portion sales against 24 portions. Exactly one can succeed, leaving eight portions. Run the focused schema and graph checks in the same shell.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts --maxWorkers=1 test/restaurant-schema.test.ts test/restaurant-impact.test.ts
```

## Trace a menu change

After the pilot builds the CLI, follow the price field from the repository root.

```sh
node packages/cli/dist/cli.mjs backend impact examples/restaurant-pilot --node meals/field/price_cents --direction downstream --limit 50
```

Find `screen/menu`, `screen/tickets`, `screen/payment` and `test/ledger`. The price feeds the tab amount through `workflow.sql` and the tab amount feeds the receipt. The [connections manifest](https://github.com/bestmaa/srijika-studio/blob/main/examples/restaurant-pilot/srijika.connections.json) declares these SQL and independent UI dependencies. Keep its source lines current when those files move. See the [graph guide](BACKEND_IMPACT_GRAPH.md) for additional consumers.

## Checklist for your own staging environment

- [ ] Start with a separate synthetic dataset. Verify backup restoration, restricted database grants and the exact migration history before switching.
- [ ] Compare public contracts, client versions and route grants. Test anonymous requests, expired sessions and each staff role.
- [ ] Carry an unfinished order across each switch. Retry duplicate commands and verify receipt IDs, stock history and totals after a forced failure.
- [ ] Stop writes during the handoff or test your own drain strategy. Restart the candidate, return to the original runtime and repeat reconciliation.
- [ ] Record your latency budget, measure representative load and agree on rollback criteria before a live rollout.

This fixture covers one dish, one location and a single currency. Stock is debited at payment. It does not reserve portions at order time. Test tax, discounts, refunds, multiple items, durable external payments, connectivity loss and multi-location permissions separately. The loopback origins use local HTTP. Validate HTTPS, cookie settings, routing and monitoring in staging. See the [runtime rollout guide](BACKEND_GO_ROLLOUT.md) and [benchmark guide](BACKEND_BENCHMARKS.md).
