# Switch a restaurant from Hono to Python and back

Use this Linux rehearsal to check a proposed runtime change against an existing client, role matrix and PostgreSQL schema. It builds on the [restaurant pilot](BACKEND_RESTAURANT.md). Each run creates synthetic users, a single dish, an empty cluster and a temporary public web server bound to loopback. No real payments are involved.

## Run the rehearsal

Use a non-root account with a supported Node and pnpm installation, Python 3.11 or newer, Chromium dependencies and the PostgreSQL server tools including `initdb`, `pg_ctl`, `pg_dump` and `pg_config`. From the repository root in Bash run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm cli:build
pnpm exec playwright install chromium
work="$(mktemp -d)"
python3 -m venv "$work/env"
"$work/env/bin/python" -m pip install 'psycopg[binary]==3.3.10' psycopg_pool==3.3.4 uvicorn==0.58.0
SRIJIKA_TEST_PYTHON="$work/env/bin/python" \
SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts --mode restaurant-python --maxWorkers=1
```

The recorded run used Node 22.23.4, Python 3.14.4 and PostgreSQL 18.6. The [test](../packages/developer-engine/test/restaurant/python.contract.ts) creates and removes its own database and temporary workspaces. Remove the disposable virtual environment when finished. Keep the [workflow SQL](../examples/restaurant-pilot/workflow.sql) in this isolated exercise. It adds triggers, changes privileges and seeds data.

## Follow one order across services

The test exports the TypeScript client once for the staff screens and ledger checks. A single browser origin keeps cookies and write-origin checks stable while the test proxy changes the upstream. Both Python entry points use the same generated service, account tables and [role grants](BACKEND_PYTHON_ROLES.md).

| Stage | API and admin hosting                                                                               | Evidence                                                                                                                                                                                                |
| ----- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | [Custom WSGI host](../examples/restaurant-pilot/python/host.py) behind an independent web server    | Open the static panel, claim the first owner in Chromium, search for Lemon rice and settle a two-portion order. Open a second tab and leave it placed. The WSGI server itself returns 404 for `/admin`. |
| 2     | TypeScript with Hono and the independent panel                                                      | Reuse all four session cookies. Two kitchen requests race to mark the second tab ready. One succeeds and one returns 409.                                                                               |
| 3     | Generated Python ASGI starter with Uvicorn serving the same [static panel](BACKEND_STATIC_ADMIN.md) | Race the second payment. Complete a third order in the browser. On the fourth order, force a movement failure, verify rollback and interrupt the next payment during shutdown.                          |
| 4     | Same starter with `SRIJIKA_ADMIN_ENABLED=false`                                                     | Even an owner gets 404 for the panel, its script, capabilities, graph and setup. The waiter's session still lists meals and cannot list receipts.                                                       |
| 5     | Hono rollback                                                                                       | Retry the interrupted payment. A 409 and exactly one receipt for that tab confirm the original commit. Reconcile the ledger, then sign out the waiter.                                                  |
| 6     | Custom WSGI host                                                                                    | The signed-out waiter session is rejected. The kitchen cookie still works. Recheck totals and the original contracts.                                                                                   |

The owner can inspect all five resources. Staff can list meals and tabs. The waiter can place a tab, the kitchen can add a preparation, and only the cashier among the staff can list and create receipts. A list grant never implies an individual meal read. Staff receive no access to the owner panel or stock movement history.

Expect four paid tabs, four preparations, four receipts and four movements of −2. Each order is two portions at 1,250 cents per portion. The total is **10,000 cents** and **16 portions** remain from 24. The test compares the generated client's results with the database rows, including ticket and receipt IDs. The price dependency check follows the menu field through the tab and receipt totals to the staff screens and the ledger test.

## Plan a runtime change

1. Back up the staging database and rehearse restoring it. Retain the previous executable, configuration, public client and reviewed migration files. Use the same public HTTPS origin for the new deployment. The loopback HTTP settings and demonstration WSGI server are local test conveniences.
2. Keep the resource declarations and migration history together. Compare OpenAPI, client files and revision byte for byte. Require an empty migration plan, verified checksums and unchanged schema. Stop and investigate any difference before routing traffic.
3. Use the restricted [PostgreSQL runtime identity](BACKEND_PYTHON_POSTGRES.md). The three command tables allow inserts only into caller-supplied columns. PostgreSQL assigns IDs and calculates the resulting state and totals. The Python provider reads the inserted row with `RETURNING`. This path needs neither an insert grant on `id` nor an update grant. Explicit policy-supplied IDs still require their normal privileges.
4. Test owner and staff sessions, individual reads, forbidden writes, the intended admin mount and headless behavior. Reconcile open tickets and inventory before switching the upstream. Keep setup disabled on an already claimed installation.

## Recover from an interrupted change

Custom storage providers retain the standard mapping interface. To let the database create IDs, explicitly set `supports_generated_insert = True` on the transaction’s row mapping and implement `insert_generated(values)` there. Return the complete saved row with its UUID inside the transaction. The service checks the result against the operation policy before committing. A method with the same name alone does not enable this path.

Drain requests before stopping the previous host. This test holds a PostgreSQL row lock, waits for a blocked payment, sends SIGTERM, checks that the listener stops accepting connections and releases the lock. It verifies that the in-flight request finishes. A forced kill or lost response can leave the caller uncertain about the commit.

If checks fail, stop new writes, route back to the saved host and compare schema, checksums and ledger. Look up an uncertain order by its original request key and a payment by tab ID before retrying. Match the receipt, stock movement and paid state together. Keep the same identifiers on a retry. If records disagree, hold writes for investigation and use a separately reviewed recovery plan. A runtime rollback leaves committed sales intact.
