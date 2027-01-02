# Changelog

All notable changes to Srijika Language Support are documented here.

## 0.32.0

- Pair the extension with CLI 0.32.0. Use [Srijika Guard](https://srijika.com/reference/guard/) in the integrated terminal to review changed files, approve test plans and check a build.
- Existing editor commands, settings and project build scripts remain unchanged.

## 0.31.1

- Keep the extension aligned with CLI 0.31.1 and its faster generated admin sign-in. Editor commands and settings are unchanged.

## 0.31.0

- Review findings from version 2 product rules in the Problems panel. The extension follows saved policy and ownership changes in the selected project.
- Pair the editor with CLI 0.31.0. Inspect effective rules, find task files and [create an application or game](https://srijika.com/docs/product-workflow/) from the integrated terminal.
- Existing projects can keep their previous configuration. No intermediate version is needed.

## 0.25.0

- Preview statically imported React components without running the package. Hover a tag to identify its module, then use the policy Quick Fix to review the exact import.
- Use typed refs and callbacks alongside architecture checks. Project policies update as the configuration changes.
- [Connect a React library](https://srijika.com/docs/react-libraries/) and [review an SDK upgrade](https://srijika.com/reference/library_graph/).

## 0.24.0

- Run **Srijika: Inspect Performance** in a trusted local folder to review a saved trace. Set `srijika.performanceCli` in User Settings to the absolute path of CLI 0.24.0.
- Compare first and repeat measurements in Output. Open Problems to jump to a reported source location. Editing the input or a referenced source clears stale findings.
- [Try the editor walkthrough](https://srijika.com/reference/vscode_performance/) or [measure a slow page](https://srijika.com/docs/performance/).

## 0.23.0

- Open **Modules** to inspect installed versions and local changes. Preview an install, review affected files and approve the current plan in a trusted workspace.
- Use **Extract Feature as Module** and **Install Local Module Archive** to [move source between projects](https://srijika.com/reference/local-module-archives/) offline.
- Review bundled and local archive upgrades. Use **Recover Module Source** to inspect a recovery snapshot before restoring files. Review database changes separately.
- Pair the extension with CLI and MCP server 0.23.0. See the [Modules walkthrough](https://srijika.com/docs/vscode/#manage-local-modules).

## 0.22.0

- Pair the extension with CLI and MCP server 0.22.0. Keep existing project roots, keybindings and editor settings. Restart the connected server after updating a pinned version.
- In the integrated terminal, [open one dependency](https://srijika.com/docs/context/#open-another-layer-only-when-needed). Check the estimate first, then request a relationship, verified source location or nearby callers.
- [Review a commit](https://srijika.com/docs/workspace-upgrade/#review-a-commit) and inspect the recommended tests. A plan never runs the tests or replaces required checks.

## 0.21.0

- Pair the extension with the 0.21.0 CLI and MCP server. Keep your existing project roots and editor settings.
- From the integrated terminal, [check a Rust API and React site](https://srijika.com/docs/workspace-upgrade/#check-a-rust-api-and-react-site) with `srijika workspace check apps --json`. Inspect each application's diagnostics before running strict checks in a trusted checkout.
- [Trace callers and tests](https://srijika.com/docs/context/#trace-a-field-across-apps) with a compact workspace query. Use the returned file and line to open the relevant source in the editor.

## 0.20.0

- Align the extension with the 0.20.0 CLI and project connection. Existing project layouts and editor settings are preserved.
- Use the shared change planner to recognize supported loopback requests when identifying tests. Unresolved calls still require a full check.
- Follow the [workspace upgrade guide](https://srijika.com/docs/workspace-upgrade/) to explore dependencies and local task activity from the integrated terminal.

## 0.16.0

- Open an inferred field match at its reported usage line in Focus Change Context.
- See when a full test run is needed and inspect the first verification warnings before editing.
- Use the same on-demand MCP profile as the terminal when opening new generated projects.

## 0.15.0

- Set a backend line limit in `srijika.rules.json`. Diagnostics use the same limit as the CLI and default to 28 meaningful lines.
- Check Go code with a boolean assignment followed by a pointer assignment without a false syntax error.
- Keep full editor diagnostics when using the optional Go package selection in the CLI.

## 0.14.0

- Focus a field to surface likely uses and related tests earlier in the change context. Inferred matches are labeled for review.
- Follow a backend field to its client call in a strict TSX dashboard or an existing JSX dashboard.
- Find the Srijika Studio mark in the Activity Bar, the migration dashboard and the owner creation view. The views use bundled artwork and work offline.

## 0.13.0

- Check Python packages, service boundaries and the 28-line limit without installing an HTTP framework.
- Follow a field or an operation to its Python owner and affected tests in multi-root workspaces.
- Enable optional Python type diagnostics in trusted folders. Structure checks continue if the selected checker is unavailable.

## 0.12.0 - 2026-12-17

- Copy a migration handoff for any MCP client and check the selected target for a Srijika server entry. Authentication stays with the client.
- Select a backend by workspace and inspect TypeScript, Rust and Go source boundaries, including projects with their own server.
- Open an operation owner, affected tests or an individual step in a dependency path. Refresh the graph after saving.
- Highlight the first excess line and unresolved registrations. Discard stale diagnostics on edits and renames.

## 0.11.0 - 2026-12-14

- Align project checks and module previews with the CLI that generates first-owner setup, team access and per-route permissions.

## 0.10.1 - 2026-12-12

- Align workspace tooling with the CLI that scaffolds the new resource directory, search and record views. Existing admin files stay in place.

## 0.10.0 - 2026-12-12

- Choose the check profile per workspace folder and inspect browser diagnostics.
- Trace a change through dependencies and tests, then open the corresponding source.
- Preview module files and migration plans before applying them with the CLI.

## 0.9.0 - 2026-12-11

- Verify backend declarations and inspect connections in SQLite workspaces with the shared compiler.

## 0.8.0 - 2026-12-09

- Show saved backend compiler diagnostics in Problems for standalone APIs and service workspaces.
- Explore backend connections and preview operation policy changes in the editor.

## 0.7.1 - 2026-10-15

- Updated coordinated release references alongside the CLI launcher patch.

## 0.7.0 - 2026-10-15

- Added explicit React Native + Expo project detection and independent Native
  diagnostics for open/dirty UI sources, ownership and Logic boundaries.
- Added Native project labels, App/entry sources and source findings to the
  current-project Structure Graph, including mixed Native/web workspaces.
- Added Expo Go Run App, Native frozen installs and Node/pnpm doctor routing.
- Kept Native files out of the web compiler, HTML/CSS completions, web quick
  fixes and web-only owner/test generation commands.

## 0.6.0 — 2026-08-31

- Added staged adoption for existing React and Next.js projects, including
  owner-aware migration planning and strict boundary verification.
- Added Next.js App Router discovery, route-aware architecture evidence, and
  safe framework primitive handling.
- Added managed Next.js live preview with bounded project startup, readiness,
  source selection, and shutdown behavior.
- Expanded Payload CMS integration guidance and coordinated package/runtime
  references for production deployment.

## 0.5.0 — 2026-08-23

- Added an always-available current-project Structure Graph independent of a
  migration session.
- Added bounded monorepo package discovery and project switching for every
  package containing its own `srijika.config.json`.
- Added App → Feature → Slot → Part / Shared ownership nodes with exact
  UI/Connector/Hook/Store/Logic/API/Types file capabilities.
- Added TypeScript import/export discovery, directional same-owner/Shared/
  cross-owner edges, unresolved-import evidence, and direct source opening.
- Mapped strict architecture diagnostics to red graph nodes and forbidden
  import edges with exact rule guidance.

## 0.4.1 — 2026-08-23

- Made generated TSX compilation and repository-boundary tests portable on
  Windows CI.
- Made reviewed pnpm dependency migrations explicitly update and then verify
  their lockfile in CI environments.
- Hardened release verification with an installed Chromium browser and a
  bounded larger heap for type-aware source linting.

## 0.4.0 — 2026-08-23

- Added a session-backed React migration dashboard with immutable source and
  bounded new/current target selection.
- Added an interactive Application → Feature → Slot → Part architecture graph
  with imports, exports, exact paths, ownership edges, and engine-linked
  violations.
- Added owner-aware Vitest and Playwright synchronization, evidence inspection,
  and complete verification commands.
- Added bounded monorepo workspace discovery and shared VS Code, MCP, and test
  orchestration for Vite and Next.js applications.
- Added MCP configuration reporting and safe migration handoff generation.

## 0.3.2 — 2026-08-16

- Hardened React migration planning, source/target containment, resumable
  sessions, and strict architecture validation.
