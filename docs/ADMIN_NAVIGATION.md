# Generated administration navigation

Build and serve a [static admin](BACKEND_STATIC_ADMIN.md) at your chosen mount. Open **Team access** and select **Roles & API access**. Back and Forward restore the previous tab. Copy a tab, record or graph URL to open the same view directly. The host must route clean page paths to the generated HTML.

![Roles and API access tab with the keyboard focus on Team access](images/admin-navigation.png)

## Session and navigation

A signed-in startup reads the public configuration, current account and capabilities. Only a signed-out visit needs the setup check. Roles requests the role directory alone. Members and Departments also need the account list.

Ordinary internal links update the page inside the existing sidebar and top bar. The menu remains available while a page loads. A newer selection supersedes earlier replies. A failed read offers **Try again**. New tabs, modified clicks, downloads and external links retain the browser's behavior.

Each page transition refreshes identity and access. A changed identity or navigation grant rebuilds the workspace. Every data request and mutation still requires server authorization. No private responses are stored for offline use. Signing out requires a successful server response. Going back after signing out requires authentication.

## Keyboard and pointer intent

Focus a visible **Team access** or **Connections** link, or move the pointer over it, to prepare its interface code. Repeated intent and opening the link share one load. The two allowed destinations are fixed in the application. Record links, query strings, external URLs and API data are never prefetched. Opening the link still checks the current account and privileges before requesting panel data.

Preparation is skipped while offline, on a reported 2G connection or with data saving enabled. Browsers without connection information use the online flag. A failed preparation never navigates or starts a data request. If the browser retains a failed module request, select **Reload panel** after restoring connectivity.

## Deploy the panel files

The default build from this checkout puts Team access in `team.js` and Connections in `graph.js`. Serve both beside `admin.js` with a JavaScript content type under your configured mount. Only these two panel files can be loaded. The built-in hosts check the files on startup and reject a split build if either file is missing or invalid. Publish each build as a unit.

When targeting an older host with a fixed four-file list, use the CLI from this checkout and run `srijika backend admin build ./shop --out ./public --bundle`. That mode includes both panels in `admin.js`. The published 0.23.0 CLI already produces four files and does not accept `--bundle`. The current hosts still accept those builds. Use a fresh directory for each build.

## Preview an order note

Open an existing **Orders** record and select **Preview note while saving**. Edit only **Note**, then choose **Save changes**. The pending preview shows the submitted note while the server handles the update. Record fields and actions stay disabled until the request finishes. A denial or network failure restores the last confirmed note in the preview and leaves your draft available for correction. A late completion cannot move you away from a different page.

The option starts unchecked. It requires permission to read and edit the text field. Multi-field updates, creation, deletion, password changes and access controls use the ordinary server response. A preview never changes permissions or writes to a local cache. A connection failure can happen after the server commits. Reload the record before retrying if the outcome is unclear.

## Verify locally

From a prepared checkout, run these commands.

```sh
pnpm --filter @srijika/cli build
node tests/e2e/static-admin.ts typescript
```

The browser test creates a disposable SQLite project at a nested mount and verifies keyboard navigation, history, request counts, stale responses, retry, sign-out, revocation and restricted access. Run it with `go` or `rust` in place of `typescript` to check the native hosts with their toolchains installed.
