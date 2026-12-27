# Generated administration navigation

Build and serve a [static admin](BACKEND_STATIC_ADMIN.md) at your chosen mount. Open **Team access** and select **Roles & API access**. Back and Forward restore the previous tab. Copy a tab, record or graph URL to open the same view directly. The host must route clean page paths to the generated HTML.

## Session and navigation

A signed-in startup reads the public configuration, current account and capabilities. Only a signed-out visit needs the setup check. Roles requests the role directory alone. Members and Departments also need the account list.

Ordinary internal links update the page inside the existing sidebar and top bar. The menu remains available while a page loads. A newer selection supersedes earlier replies. A failed read offers **Try again**. New tabs, modified clicks, downloads and external links retain the browser's behavior.

Each page transition refreshes identity and access. A changed identity or navigation grant rebuilds the workspace. Every data request and mutation still requires server authorization. No private responses are stored for offline use. Signing out requires a successful server response. Going back after signing out requires authentication.

## Verify locally

From a prepared checkout, run these commands.

```sh
pnpm --filter @srijika/cli build
node tests/e2e/static-admin.ts typescript
```

The browser test creates a disposable SQLite project at a nested mount and verifies keyboard navigation, history, request counts, stale responses, retry, sign-out, revocation and restricted access. Run it with `go` or `rust` in place of `typescript` to check the native hosts with their toolchains installed.
