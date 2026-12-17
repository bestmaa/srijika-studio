# Check Orders API compatibility

Run the same HTTP requests against the default TypeScript service and a candidate backend. The checks compare observable responses and follow-up reads. The server can use any language or HTTP library.

## Run both HTTP hosts locally

Start at the repository root on Linux or WSL with the [workspace toolchain](DEVELOPMENT.md), a C compiler and PostgreSQL server binaries. Use a non-root account so `initdb` can create a cluster. Leave `SRIJIKA_ORDERS_BASE_URL` unset.

```sh
pnpm install --frozen-lockfile
SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" pnpm test:orders-compat
```

Local mode runs the same checks against the default Hono host and the [Node HTTP example](../examples/node-http/README.md). Each gets a temporary PostgreSQL cluster, a compiled [shipping worker](../tests/fixtures/backend/shipping.c), a loopback listener and a synthetic owner. The fixture stops the service and removes the cluster after each run. No browser is required. For transport checks use the [adapter suite](BACKEND_ADAPTER_TESTS.md#compare-the-two-http-hosts). For dashboard builds and browser checks, use the [full Orders reference](BACKEND_ORDERS_REFERENCE.md).

## Check another backend

Setting `SRIJIKA_ORDERS_BASE_URL` selects one external backend and skips both local hosts.

**Use an isolated, disposable service with an empty Orders table.** The tests create, update and cancel orders, attempt sign-in and revoke a session. They leave data on external services. Destroy the test instance after the run and provision a fresh one before repeating it. Never point this command at production.

1. Implement the [Orders resource](../tests/fixtures/backend/orders/orders.resource.ts) with an additional private text field `internal_note`. Populate that field on the server during creation to exercise field visibility. Omit the later `tracking_code` migration from the full reference. Match the [cancellation behavior](../tests/fixtures/backend/orders/cancel.mjs.in), including shipping failure.
2. Prepare distinct synthetic editor and reader tokens. Grant both actors `GET /api/orders` and `GET /api/orders/:id`. Grant the editor `POST /api/orders`, `PATCH /api/orders/:id` and `POST /api/orders/:id/cancel`.
3. Complete [owner setup](BACKEND_ADMIN.md) on the test service. Expose the managed identity routes under `/api/_modules/auth` and the permissions endpoint at `/api/_admin/capabilities?resource=orders`. Keep secure session cookies enabled even on loopback. For the default service, leave `SRIJIKA_LOCAL_HTTP` unset.
4. Export the four variables below through a secret store or CI secrets. Keep them out of source control and test output.

| Environment variable          | Value                                    |
| ----------------------------- | ---------------------------------------- |
| `SRIJIKA_ORDERS_EDITOR_TOKEN` | Editor token without the `Bearer` prefix |
| `SRIJIKA_ORDERS_READER_TOKEN` | Reader token without the `Bearer` prefix |
| `SRIJIKA_ORDERS_USERNAME`     | Synthetic owner's username               |
| `SRIJIKA_ORDERS_PASSWORD`     | Synthetic owner's password               |

Replace the example address with the disposable service's origin. Omit `/api`, credentials, query and fragment. Use HTTPS unless the host is `localhost`, `127.0.0.1` or `[::1]`.

```sh
SRIJIKA_ORDERS_BASE_URL=http://127.0.0.1:3000 \
SRIJIKA_ORDERS_DISPOSABLE=1 \
pnpm test:orders-compat
```

## What a passing run means

The [Orders checks](../packages/developer-engine/test/compatibility/orders.ts) compare HTTP status, JSON content type and the entire response body. They validate generated IDs as UUIDs and reuse them for subsequent reads and writes.

| Check                | Expected behavior                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Visibility           | The initial order list is empty. The private `internal_note` field never appears in an order response.                                                       |
| Creation and updates | Creating `Beta` and then `Alpha` returns 201. Updating `Beta` to `Beta updated` returns 200.                                                                 |
| Reads                | Sorting by note with a page size of one returns `Alpha` first, then `Beta`. Filtering by `Beta` selects only that order.                                     |
| Access               | Anonymous listing and reader writes return 403.                                                                                                              |
| Validation           | An invalid ID, a page limit of 101 or a private field in a filter returns 400. A valid ID with no matching record returns 404.                               |
| Cancellation         | Two simultaneous requests with `{"grams":100}` produce one cancellation. Both responses and a later read report `shipping_cents: 110` and `cancel_count: 1`. |
| Rollback             | Submitting `{"grams":-1}` for `Beta updated` returns 502 with `{"error":"Gateway worker stopped."}`. A subsequent read confirms the order is unchanged.      |
| Session              | The owner can sign in, use the session and sign out. Replaying the revoked cookie fails.                                                                     |

The [session checks](../packages/developer-engine/test/compatibility/sessions.ts) require a failed login to return 401 without a cookie. A successful login issues an eight-hour `sj_session` cookie with `Secure`, `HttpOnly`, `SameSite=Strict` and `Path=/`. After logout, the old cookie must return 401 on `me` and 403 on the permissions endpoint.

## Review a contract change

1. Reproduce a failure against the default service and a clean candidate using the same test revision. Compare the failing method, path, status and response shape. Keep server setup outside the expected results.
2. For a deliberate change, describe the client impact and migration path in the pull request. Update the shared expectations and this guide together. Preserve exact checks for permissions, error messages and record visibility. Avoid per-runtime exceptions.
3. Run both targets again. Check that the [negative controls](../packages/developer-engine/test/compatibility/orders.test.ts) still detect a changed status, a leaked private field and a duplicate cancellation.
