<img src="https://raw.githubusercontent.com/bestmaa/srijika-studio/main/apps/vscode-srijika/media/srijika-icon.png" width="64" height="64" alt="Srijika Studio" />

# Srijika Language Support

Use Srijika Studio in VS Code to check UI components, trace backend changes
and browse the structure of your project. Select the Srijika icon in the
Activity Bar to open **Structure** and **Migration**.

Pair Srijika Language Support with the matching CLI and MCP server. In a
version 3 workspace, run `srijika workspace view .` in the integrated terminal.
Open the printed local URL to trace a field to its tests or check **Activity**.
See the [upgrade guide](https://srijika.com/docs/workspace-upgrade/) for
installation, existing manifests and rollback.

To inspect just one connection, open the [layered example](https://srijika.com/docs/context/#open-another-layer-only-when-needed)
in the integrated terminal. Use `--estimate` to preview the cost. Layer 3
reports one-based lines and columns where evidence is available. Use
**Go to Line/Column** in the named file. A source excerpt may be withheld.

VS Code's built-in TypeScript service handles TypeScript, React JSX, HTML
attributes, navigation and IntelliSense. Srijika adds Studio's stricter
authoring checks.

The extension validates documents ending in the resolved `uiSuffix`
(`.ui.tsx` by default) with `@srijika/tsx-compiler` when they are opened,
changed, or saved. Compiler diagnostics are shown as editor
squiggles, and compiler-provided text edits are exposed as Quick Fixes. Inside
intrinsic JSX opening tags it also suggests the supported props and event bindings
such as `onClick={props.onOpen}`. The extension does not contain a second set of
Srijika syntax rules; completions and diagnostics use the shared compiler catalog.
Typing `<` also offers only the intrinsic HTML elements supported by the current
Srijika compiler. Generated projects enable Emmet for TSX and VS Code's normal CSS
language suggestions for `.css` files.

## Third-party React components

Use a static import for an external JSX tag in a UI file. TypeScript supplies
prop completion, definitions and type errors from the installed package.
Hover over the opening tag to see which package Studio will represent with a
read-only placeholder. Previewing the source never runs the SDK. Pass callbacks
and refs through typed props and keep methods and cleanup in the owning hook.

By default `libraries.externalComponents` is `auto`. A project can require
`registered` adapters or use `restricted` with exact module paths. To approve
only one subpath, add this section to the existing `srijika.config.json` object.

```json
{
  "libraries": {
    "externalComponents": "restricted",
    "allowedImports": ["@example/maps/react"]
  }
}
```

For `SRIJIKA2006`, choose **Quick Fix > Review library policy in
srijika.config.json**. It opens the current folder's policy without changing
the allowed imports. A package root does not implicitly approve its subpaths.
For `SRIJIKA2007`, replace spreads or inline behavior with explicit props.
Keep the **all** check profile to see both ownership and visual findings.
The extension rechecks open files when you edit the configuration, including
unsaved changes. TypeScript path aliases and imports that resolve to scanned
files under `compilerOptions.baseUrl` still follow project ownership rules.
For example, with `baseUrl` set to `./src`, `features/two/Two.ui` resolves to
`src/features/two/Two.ui.tsx` when that file exists in the scanned project.

## Next.js projects

In Next.js App Router projects, the same compiler recognizes exact registered
`next/link`, `next/image`, and project-local presentation component imports.
Open page, layout, and route sources also receive shared server/client boundary
diagnostics. Preview metadata is source-only; the extension never imports those
runtime modules. See
[`docs/NEXT_FRAMEWORK_ADAPTER.md`](https://github.com/bestmaa/srijika-studio/blob/main/docs/NEXT_FRAMEWORK_ADAPTER.md).

## React Native + Expo projects

A project containing both `srijika.config.json` and the explicit
`srijika.native.json` `expo-go-v1` profile uses the independent Native compiler
from `@srijika/native/editor`. React/Vite and Next.js retain their existing
compiler, quick fixes and server/client boundary checks. Expo's
`expo/tsconfig.base` is accepted only for a validated Native profile.

Open the complete Native project folder. Native UI files receive live
**Srijika Native** diagnostics, including native component/prop/style rules,
callback contracts and source ranges. Architecture checks additionally cover
Native App/navigation sources, private ownership and framework-free Logic.
Dirty editor buffers are checked before save. Malformed Native profiles report
setup errors and do not fall back to the web compiler. Native modules are never
loaded to produce diagnostics or the graph; the extension does not install Expo,
React Native, Android Studio or JDK in the editor host.

Use **Srijika: Open Current Project Structure Graph** to inspect the Native
App -> Feature -> Slot -> Part / Shared hierarchy, imports, exports and findings.
The graph is labelled **React Native + Expo**, includes `App.tsx` and the runtime
entry, and refreshes from editor changes. Project switching supports Native and
web packages in the same workspace. The closest configured project owns a file.

**Run App** launches the installed Expo CLI explicitly in Expo Go mode.
**Install / Sync Dependencies** uses the Native project's frozen pnpm lockfile;
**Doctor** checks its Native profile and Node/pnpm tools. Set
`srijika.nativeConnection` to `tunnel` for WSL or blocked LAN access, or `lan` for
same-network preview; `srijika.nativeDevPort` defaults to 8081. Scan the terminal
QR code with Expo Go on a physical phone.

Native JSX IntelliSense stays with VS Code's TypeScript service and the project's
installed React Native types. Web HTML/CSS completions and web source quick fixes
are not offered in Native UI. The web ownership-creation dialog and automated
Vitest/Playwright owner-test commands are unavailable for Native projects; edit
Native owners directly and run `pnpm verify`. The desktop-to-phone Inspector
bridge and advanced Native compiler components remain later milestones.

## Backend projects

Open the whole service workspace to include dashboards and migrations. Open
only the API directory to keep the graph inside that folder. In a multi-root
window, start from a file in the project you want to inspect. With no matching
file, choose the project by directory, target and mode.

The editor reads the saved `srijika.backend.json` and the API entry in
`srijika.workspace.json`. A standalone API can use a single target in
`srijika.bindings.json`. With multiple targets, choose one when opening the
graph. An existing database marker alone selects TypeScript. To check an
independent Go or Rust package with your own server, save `{"version":1}` in
`srijika.go.json` or `srijika.rust.json` beside the package manifest. An
architecture-only project checks source dependencies without starting a server
or offering managed operation edits.

### Check an existing backend

**Srijika: Focus Change Context** opens inferred field uses at their reported lines and indicates when uncertain dependencies require the full test suite. Expand the warning summary to see the first five reasons. See [change planning and MCP profiles](https://srijika.com/docs/context/#plan-one-change).

The editor reads the [backend line limit](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_ARCHITECTURE_ONLY.md#adjust-the-backend-line-limit)
from `srijika.rules.json` beside the backend manifest. For example, save
`{"version":1,"maxMeaningfulLines":80}` to flag the 81st meaningful line.
Remove the file to restore the default of 28.

For a large Go service, run a [package check](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_GO_ARCHITECTURE.md#adopt-one-package-at-a-time)
from the terminal. The editor continues to check the full configured build.

### Trace an order field to the dashboard

In a workspace with the generated seller app, run **Srijika: Explore
Backend Connections**. Select `orders/field/note`, choose the seller page
and choose **Open source**. The editor selects the `client.orders.list` call in
`apps/seller/app/page.tsx` for a strict dashboard or `page.jsx` for an
existing JavaScript dashboard. Save changes and refresh to update the graph.

To find tests, run **Srijika: Focus Change Context** and choose the same
field. Matching property uses and related tests appear early in the results.
A property name can occur on unrelated objects. Review the reason on rows
marked **inferred** before changing a file. See the
[context guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/CONTEXT.md)
for paging and the optional CLI token budget.

### Check Python

Open a Python file in a plain source folder or add `{"version":1}` to
`srijika.python.json` at the package root. Architecture diagnostics work
without an interpreter or web framework. In a trusted workspace, set
`srijika.pythonChecker` in **User Settings** to an absolute executable or
JavaScript entry point for an optional strict type check. Leave it empty to
use only built-in checks. See the [Python editor walkthrough](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PYTHON_EDITOR.md)
for splitting a handler and tracing related tests and clients.

### Fix a private import

Suppose a Go module named `example.org/shop` imports
`example.org/shop/features/orders` from `features/billing/entry.go`. Select
the `backend/import` entry in **Problems** to highlight that import. If both
features need the same tax calculation, move just that calculation into
`shared/tax`. Import `example.org/shop/shared/tax` from both features and
keep the order handler private. Save both files and verify the warning clears.

The first line over the configured limit is highlighted. Split a long handler
into private parts under its operation. For a broken registration, follow the
diagnostic to the file or symbol in `srijika.bindings.json`. Match its spelling
and case to the saved implementation. The bundled analyzers read TypeScript,
Rust and Go directly. If a target has no bundled analyzer, check the target and
extension version before installing any toolchain.

### Trace an order change

1. In the Go or Rust hybrid Orders example, save a change to the status field.
   Run **Srijika: Explore Backend Connections** and search for
   `orders/field/status`.
2. Choose **Inspect impact path**. Select a downstream result such as the
   cancellation client and open a step to see the source of that connection.
   **Switch direction** shows dependencies.
3. Select `orders/operation/cancel`. **Open operation owner** opens the
   implementation. For a built-in operation, it opens the resource declaration.
   **Affected tests** searches across pages and apps. Choose a test to open it.
   Missing dynamic connections can be declared in `srijika.connections.json`.
4. Unsaved edits hide old diagnostics for that project. Save and choose
   **Refresh after edits**. Reopen the list after changing the workspace or
   target. **Srijika: Edit Backend Operation** previews a managed policy change
   and checks the selected API again before applying it.

## Install in VS Code

Install **Srijika Language Support** from the
[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=srijika.srijika-language-support)
or search for it in VS Code's Extensions view. The stable extension identifier
is `srijika.srijika-language-support`.

For a local Srijika Studio development build:

1. From the Srijika Studio repository run
   `pnpm --filter srijika-language-support install:local`.
2. Reload VS Code.
3. Open the complete Srijika project folder and run its pinned install once. React
   IntelliSense needs the project's `react` and `@types/react` packages; opening only
   a loose file cannot provide that project context. Generated projects deliberately
   use VS Code's built-in TypeScript SDK instead of forcing a platform-specific
   `node_modules/typescript` SDK path.

If every JSX tag reports that `react/jsx-runtime` or `JSX.IntrinsicElements` is
missing, first finish **Install / Sync**, then run **Developer: Reload Window**.
Those messages come from an incomplete/stale React project, not from a Srijika
restriction. After reload, normal TSX support and Srijika diagnostics run together.

The generated project recommends `srijika.srijika-language-support` automatically.
Run **Srijika: Open Setup and Language Support Guide** at any time for this guide.

## Current project Structure Graph

Open the **Srijika** Activity Bar and use the hierarchy icon in the **Structure**
view, or run **Srijika: Open Current Project Structure Graph**. Unlike the
migration graph, this panel does not require a migration session. It scans the
currently selected configured project and renders its live source architecture:

```text
App
|-- Features -> Feature -> Slot -> Part
`-- Shared -> UI / Widget / Headless Capability
                    |
        UI -> Connector -> Hook / Store / Logic / API / Types
```

Click an owner to expand its exact files. Click a file to see incoming and
outgoing imports, named exports, capability, package dependencies, unresolved
imports, and strict-rule findings, then open the source directly. Blue edges
stay inside one owner, green edges consume Shared, dashed amber edges cross
owners, and red edges/nodes come only from matching validator evidence. Search,
violations-only filtering, dependency visibility, collapse, zoom, refresh, and
saved panel state are built in.

The scanner uses the same bounded file/byte limits, symlink rejection,
configuration, aliases, and architecture validator as the editor diagnostics.
In a monorepo it discovers each bounded package with its own
`srijika.config.json`; **Switch project** changes the graph without granting one
package access to another package's source.

## React migration dashboard

Open the **Srijika** Activity Bar container and expand **Migration**, or run
**Srijika: Open React Migration Dashboard**. This is a real VS Code webview over
the shared migration engine and the persisted target session; it does not keep
an alternate plan in extension storage.

1. Choose the existing React folder. It is treated as an immutable source.
2. Keep **New target folder** to type or browse to a separate target. The
   suggested sibling path ends in `-srijika`.
3. Use **Current workspace target** only when the open workspace is an eligible
   empty target or already contains the same resumable migration. A normal
   populated project is rejected; this option never authorizes in-place
   conversion or overwrite.
4. Run **Start / Resume Migration**. The dashboard displays the bounded file
   inventory, canonical Feature / Slot / Part / Shared owner tree, ordered
   migration slices, applied/verified progress, and exact blockers.
5. Use **Refresh status** after the CLI, Srijika Studio or an MCP client
   advances the same session. Use **Run verification** for engine-owned project checks and
   **Full session JSON** for the complete uncapped machine-readable plan, or
   **Open target** to continue in a separate VS Code window.

### Migration handoff

**Srijika Language Support** shows **Active** when this dashboard is running.
To use an optional MCP client, choose **Refresh** under **Migration handoff**.
The extension checks only `.vscode/mcp.json` and `.mcp.json` in the selected
target, or the current workspace before you select a target. **Configured**
means a readable Srijika server entry exists. Confirm authentication and the
live connection in your MCP client. You can also migrate entirely in VS Code.

With an absolute target path, choose **Copy migration handoff** to share the
target and the next unverified slice of the loaded session. Review the path
before sharing it. The handoff includes no connection settings. After switching
targets, use **Refresh status** to load the new session before copying.

VS Code decides where an Activity Bar container is placed, so an extension
cannot force itself onto the right edge. To keep Migration on the right, enable
**View -> Appearance -> Secondary Side Bar**, then use the Migration view title
menu and **Move View -> Secondary Side Bar**. The Structure tree can remain on
the left while the migration dashboard stays on the right.

### Interactive architecture graph

After a migration session exists, choose **Open Architecture Graph** in the
Migration dashboard, use its title-bar hierarchy icon, or run **Srijika: Open
Migration Architecture Graph**. The graph opens in a full editor panel so a
real project is not compressed into the sidebar.

The initial view is compact: Application -> Features / Shared / Project ->
Feature -> Slot -> Part. Click an owner to expand its source modules. Selecting
an owner or module shows its role, source path, canonical target paths, imported
modules/packages, named exports, and engine-linked violations. Applied modules
come from a bounded read-only inspection of the real converted target, so the
UI -> Connector -> Hook/Store/API edges and exports are exact. Pending work is
marked as planned source. Named source exports are loaded lazily through the
migration engine's bounded, immutable slice context; the webview never reads
arbitrary paths or keeps a second architecture plan.

Graph edges have explicit meanings:

- gray: ownership hierarchy;
- blue: import inside one owner;
- green: import from a Shared owner;
- dashed amber: cross-owner source dependency that migration must review; and
- red node border: an actual unresolved import or engine-reported migration,
  Srijika diagnostic, architecture, target-graph, or verification failure.

A cross-owner edge is not automatically mislabeled as a violation. It becomes
red only when engine evidence fails. Search, import-edge visibility,
violations-only filtering, collapse, zoom, refresh, and exact source opening are
available from the same panel.

## Feature architecture and ownership

Srijika validates the `feature-slot-part-v1` downward ownership model across the
whole project. The canonical source tree is the resolved
`{featuresRoot}/<feature>` (`src/features/<feature>` by default). A feature
owns optional `slots/`; each slot may own optional `parts/`. Parent stores and
hooks may be consumed anywhere below their owner, while child-private modules
cannot move upward or sideways into a parent or sibling.

Ownership is promoted only as far as its real consumers require: one Part keeps
it in that Part; two Parts promote it to their Slot; two Slots promote it to
their Feature; and two Features promote it to the resolved `sharedRoot`
(`src/shared` by default).

```text
Home feature
|-- Home.ui.tsx                    required, props-only UI
|-- Home.connector.tsx             required runtime gateway
|-- useHome.ts                     optional public Hook gateway
|-- home.store.ts                  optional; Home + all descendants
|-- home.logic.ts                  optional business rules
|-- home.api.ts                    optional HTTP boundary
|-- home.types.ts                  optional owner contracts
`-- slots/navigation
    |-- Navigation.ui.tsx          required slot UI
    |-- Navigation.connector.tsx   required runtime gateway
    |-- useNavigation.ts           optional public Hook gateway
    |-- navigation.store.ts        Navigation subtree only
    `-- parts/user-menu
        |-- UserMenu.ui.tsx
        |-- UserMenu.connector.tsx required runtime gateway
        |-- useUserMenu.ts         optional public Hook gateway
        |-- userMenu.store.ts      UserMenu subtree only
        `-- userMenu.logic.ts      UserMenu subtree only
```

Those flat Hook/Store paths are the small-owner mode. Adding another behavior
or state concern moves the gateway to `hooks/useHome.ts` or
`stores/home.store.ts` and creates only owner-prefixed private files beside it.
The extension rewires imports and removes the root gateway atomically; both
locations can never coexist.

Cross-feature code has three canonical, non-freehand shapes. The paths below
show the default `sharedRoot`; configured roots and suffixes are resolved before
discovery or creation:

```text
src/shared/ui/button
|-- Button.ui.tsx                  required pure props/events UI
`-- button.types.ts                optional; no runtime imports

src/shared/widgets/user-menu
|-- UserMenu.ui.tsx                required pure reusable UI
|-- UserMenu.connector.tsx         required and only runtime UI gateway
`-- useUserMenu.ts                 optional strict runtime chain

src/shared/capabilities/auth
|-- useAuth.ts                     optional public React gateway
|-- auth.store.ts                  optional shared client state
|-- auth.logic.ts                  optional rules
|-- auth.api.ts                    optional transport
`-- auth.types.ts                  optional contracts
```

A Shared UI Primitive allows only UI and optional Types. A Shared Widget uses
the same Connector -> Hook -> Store -> Logic -> API chain as a Feature. A
Headless Capability has no UI or Connector and must contain at least one Hook,
Store, Logic, or API layer. Shared code can never import a Feature or another
owner's private internals.

Allowed access:

| Owner module               | Feature root | Owning slot |      Slot parts | Sibling slot | Other feature |
| -------------------------- | -----------: | ----------: | --------------: | -----------: | ------------: |
| Feature Store / Hooks      |          YES |         YES |             YES |          YES |            NO |
| Slot Store / Hooks / Parts |           NO |         YES |             YES |           NO |            NO |
| Part-private Store / Hooks |           NO |          NO | owning part YES |           NO |            NO |

When two siblings need a private module, do not cross-import it. Promote it to
their nearest common owner. Pure files ending in the resolved `uiSuffix`
(`.ui.tsx` by default) never import stores, hooks, or Connectors; a matching
Connector performs that wiring and supplies typed props.
Run **Srijika: Check Feature Architecture** to validate the complete workspace.

The extension resolves the complete project contract before it discovers,
previews, or creates files. `srijika.config.json` requires exact
`sourceOfTruth: "tsx"` and a normalized configured entry ending in the resolved
UI suffix. An omitted `architecture` object uses defaults; an explicit object
must declare profile `feature-slot-part-v1`. Its twelve optional overrides are
the Feature/Shared roots, Slot/Part/Hook/Store directory names, and
UI/Connector/Store/Logic/API/Types suffixes. Roots are bounded,
project-relative, non-overlapping, and symlink-safe. Directory names and
suffixes are case-insensitively distinct; suffixes are basename-only and no one
suffix may end with another. Invalid explicit configuration fails closed.

Root `tsconfig.json` is parsed as JSONC. `extends` is rejected, `references`
must be absent or empty, and `compilerOptions.baseUrl` must be omitted. Only
exact and slash-delimited terminal `/*` `compilerOptions.paths` aliases are
portable; their first target must stay inside the project. Vite-only aliases do
not become architecture aliases until the same mapping exists in that root
TypeScript configuration.

The configured entry remains authoritative and is included in the bounded scan
even if it is outside the ownership roots. It is still a behavior-free UI and
receives `SRIJIKA4119` computed-module, `SRIJIKA4120` unresolved-alias, and
`SRIJIKA4121` missing/outside-root source-import checks. Complete scans reject
symlinks or partial results and are capped at 4,096 sources, 32,768 entries,
4,096 directories, depth 32, 4 MiB per source, and 24 MiB total.

For an existing application, the versioned `adoption.ownership` block can
select managed roots and mark complete owners as adopted. VS Code uses the same
resolved plan as the CLI: adopted owners receive strict architecture and UI
diagnostics, pending owners stay report-only, and the Structure Graph displays
governed/pending/blocked/excluded coverage without claiming partial adoption is
complete. See [`docs/BROWNFIELD_ADOPTION.md`](https://github.com/bestmaa/srijika-studio/blob/main/docs/BROWNFIELD_ADOPTION.md).

Every UI rejects identifier/property Hooks, browser/runtime globals, local or
external state/router/request/query behavior, and callable utilities. Only
type-only imports, safe React JSX support, JSX-only presentational bindings,
and CSS/image/icon/font/audio/video assets are accepted. Types is passive and
must use `import type`/`export type`. Logic keeps deterministic business rules
but rejects React/query/router/state lifecycle, browser globals, and transport
APIs/modules; transport belongs in API.

### Fast application runtime

The Structure title bar now provides **Run App**, **Stop App**, and **Doctor**.
Run App starts the project's real Vite server on a strict port, so React Fast
Refresh and Srijika's Connector preview bridge stay active while UI Sources
change. The extension and CLI share project detection and command planning.

Node compatibility mode is the default. Set `srijika.runtime` to `bun` only
when you want the optional Bun-powered Vite turbo path; if Bun is unavailable
or the project is not Vite-based, Srijika reports the reason and safely falls
back to Node. Dependency installation still follows the detected lockfile and
package manager, so changing the JavaScript runtime never silently changes the
resolved dependency graph.

### Strict visual creation

Open the **Srijika** Activity Bar icon and expand the **Structure** view. Every
canonical Feature, Slot, and Part owner has an inline `+` action. The same flow
is also available by right-clicking an exact ownership folder in the normal VS
Code Explorer and running **Srijika: Add Strict Feature / Shared Owner...**:

```text
{featuresRoot} -> New Feature
Feature root  -> Feature capabilities or New Slot
Slot root     -> Slot capabilities or New Part
Part root     -> Part capabilities only
{sharedRoot}  -> New Shared UI Primitive, New Shared Widget, or New Headless Capability
Shared owner  -> Only the capabilities valid for that exact shared owner kind
```

For an existing Feature, Slot, or Part, the form first shows its complete file
checklist. Created files stay visible as checked, disabled `Created` entries;
missing Connector, Hook, Store, Logic, API, and Types entries can be selected
individually or with **Select all missing files** and created as one safely
rewired batch. `New Slot` and `New Part` remain separate choices in the same
form, so completing an owner never hides child creation.

If Hook or Store already exists, **Add private Hook / Store behavior** accepts a
suffix such as `Keyboard` or `Filters`. It derives `useOwnerKeyboard.ts` or
`ownerFilters.store.ts` and switches the capability from flat to expanded mode
when necessary. `index.ts`, custom prefixes, mixed layouts, and deeper
`hooks/`/`stores/` folders are rejected by the same workspace validator.

For a new Feature, Slot, or Part, enter one normalized PascalCase name and tick
only the optional Hook, Store, Logic, API, and Types you need. UI + Connector
are always required. The visual form displays every exact path while you type,
without rebuilding the form or losing input focus. The extension derives every
path, rejects arbitrary folders and alternate names, preflights duplicates, and
commits the validated files together without overwrite. When an existing custom
Connector needs a new Hook boundary, Srijika preserves its behavior and inserts
only the required Hook import and call. The sidebar and Explorer command both
use the same scaffold engine as the strict project contract.

## Product rules in 0.31.0

Open a project with a version 2 `srijika.rules.json`. Save the file and
review the findings in **Problems**. From the integrated terminal, run
`srijika policy . --json` to see effective ownership and line limits.
[Review the available profiles](https://srijika.com/reference/product-profiles/)
or [start a new project](https://srijika.com/docs/product-workflow/).

## Complexity policy

The shared Srijika compiler reports editor diagnostics when a file ending in
the resolved `uiSuffix` (`.ui.tsx` by default) exceeds any of these project
rules:

- 200 meaningful lines in the exported UI function. Its local or resolved
  owner-local type-only props interface,
  blank lines, and comments are excluded from this function count.
- 300 meaningful lines in the complete resolved UI Source file.
- 16 top-level component contract members. Data props, events, ReactNode slots,
  and optional props all count.

Because these diagnostics come from `@srijika/tsx-compiler`, Studio and the VS
Code extension always enforce the same policy.

## Command

- **Srijika: Inspect Performance** (`srijika.inspectPerformance`) reads the
  selected trusted folder's saved `srijika.trace.json`. Set
  `srijika.performanceCli` in User Settings to the absolute path of a trusted
  executable or `cli.mjs` with support for `performance inspect`. Review cold
  and warm measurements in **Output > Srijika Performance** and press F8 to
  visit findings in **Problems**. See the
  [performance walkthrough](https://srijika.com/reference/vscode_performance/).
- **Srijika: Check Current UI File** (`srijika.checkCurrentFile`) validates the
  active document ending in the resolved `uiSuffix` and writes a summary to the
  Srijika output channel.
- **Srijika: Check Strict Project Architecture** (`srijika.checkArchitecture`)
  validates Feature and Shared ownership with the same project rule engine.
- **Srijika: Open Migration Architecture Graph**
  (`srijika.openMigrationArchitecture`) opens the session-backed interactive
  ownership, import/export, Shared dependency, and violation graph.
- **Srijika: Open Current Project Structure Graph**
  (`srijika.openProjectArchitecture`) opens the live configured-project graph
  without requiring a migration session, including monorepo package selection.
- **Srijika: Add Strict Feature / Shared Owner...**
  (`srijika.addOwnershipCapability`) opens the strict visual scaffold form from
  the Structure `+` action or Explorer folder context menu.
- **Srijika: Refresh Structure** (`srijika.refreshStructure`) refreshes the
  Feature -> Slot -> Part and canonical Shared owner hierarchies.
- **Srijika: Run App** (`srijika.runApp`) starts the real strict-port Vite app.
- **Srijika: Stop App** (`srijika.stopApp`) terminates the managed VS Code task.
- **Srijika: Run Doctor** (`srijika.doctor`) audits Node, Bun, package manager,
  lockfile, and project scripts through the shared developer engine.
- **Srijika: Sync Owner Vitest / Playwright Tests** (`srijika.syncOwnerTests`)
  safely creates or updates the generated Vite or Next.js owner-test harness,
  while preserving authored fixtures and refusing unknown file collisions.
- **Srijika: Show Owner Test Evidence** (`srijika.showTestEvidence`) reads the
  generated Vitest and Playwright JSON reports and shows every owner as passed,
  failed, uncovered, or not-run. Missing reports and verification gates never
  appear green.
- **Srijika: Verify All Owner Tests** (`srijika.verifyOwnerTests`) synchronizes
  the adapter and package contract, installs the resolved test toolchain and
  Chromium, then runs architecture, typecheck, Vitest, and Playwright gates.

## Development

```sh
pnpm --filter srijika-language-support typecheck
pnpm --filter srijika-language-support test
pnpm --filter srijika-language-support build
pnpm --filter srijika-language-support install:local
```

The build bundles the extension and compiler for Node.js while leaving the
VS Code runtime API external. Output is written to `dist/extension.cjs`.

To verify the integration in a real VS Code Extension Development Host:

```sh
pnpm native:build
pnpm --filter srijika-language-support build
pnpm --filter srijika-language-support prepare:native-host-test
```

Run the printed `launch` command with your installed VS Code. On WSL, run it
in Windows PowerShell; fixtures and the bundled extension are placed in a local
Windows temporary directory. The test uses a separate profile with Native,
React and Next.js fixture folders. It checks live unsaved Native diagnostics,
recovery, malformed-profile isolation, the Native graph command, React library
hovers, unsaved library policy changes, Quick Fix navigation and web compiler
regressions. A successful host test writes `host-report.json` at the printed
report path. It does not install fixture dependencies or mobile
build tools.

## Check profiles and change context in VS Code

Open the project root in VS Code and save the files. In a service workspace,
open the directory containing `srijika.workspace.json` so sibling dashboards
are in scope. In a multi-root window each command asks for a folder first.

1. Press Ctrl+Shift+P (Cmd+Shift+P on macOS) and run **Srijika: Choose Check
   Profile**. Select with the arrow keys and Enter. The command sets
   `srijika.checkProfile` for this workspace or the chosen folder.
2. Run **Srijika: Focus Change Context**. Type a field, file or route, then
   press Enter. Tab through the connections. Press Enter on a name to refocus
   or on **Open** to jump to its source. Save edits and choose **Refresh**
   before following links. If the target was renamed, reopen the picker.
3. Run **Srijika: Preview Module Changes**. Choose a module and optionally
   a dashboard. Escape cancels the picker. Tab to **Migration preview**
   and press Enter for SQL. Review the changed paths, conflicts and plan ID.
   Closing the tab makes no changes. Use the CLI for a fresh dry run and
   compare IDs before applying a reviewed plan.

| React setting   | Problems panel                          |
| --------------- | --------------------------------------- |
| `all` (default) | Srijika Architecture and Srijika Visual |
| `code`          | Srijika Architecture                    |
| `visual`        | Srijika Visual                          |

Native, backend and browser markers select their own diagnostics. Their
checks remain active independently of the React setting.

## Manage local modules

From the Srijika activity bar, open **Modules** and expand a project. The
tree shows available bundled modules, installed versions and portable
receipts. When you open a command from the Command Palette in a multi-root
window, select the project first. Tree actions use the project on the
selected row.

1. Use the arrow keys to select a module and press Enter to inspect it or
   preview installation. Press Shift+F10 for context actions such as disable,
   remove or transfer ownership. Available actions depend on the backend.
2. Review affected files, retained resources and any migration preview.
   Tab to a linked path and press Enter to open its source. Save changes
   before opening a fresh plan.
3. Tab to **Approve reviewed plan** and confirm in the modal. Workspace
   trust, saved files and a current plan are required. If you decline,
   reopen the action to start another review.

The **Extract Feature as Module** command reviews eligible feature files and
dependency edges. Use **Install Local Module Archive** to review a `.sjm`
inside the selected folder. You can use both actions offline. See the
[module command guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/MODULE-COMMANDS.md)
for archive packaging and separate database migration steps. In **Help:
Open Walkthrough**, choose **Manage local Srijika modules** to open the
view and try an install preview.

The table below describes compatibility for the separate **Srijika:
Preview Module Changes** command.

| Version combination                                                  | Available workflow                                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Extension 0.9.1                                                      | Existing architecture and backend commands                                             |
| Extension with the new commands and CLI 0.9.1 or earlier             | Built-in checks, context and review only. Update the CLI to apply module plans.        |
| Extension with the new commands and a CLI declaring `module-plan-v1` | Preview in VS Code and review the corresponding CLI dry run                            |
| Missing CLI or unreadable linked installation                        | Embedded checks, context and read-only preview. Verify support in CLI help separately. |

The extension reads the local `@srijika/cli` package metadata under
`node_modules` without executing project scripts. A global CLI is not detected.

See [the illustrated guide](https://srijika.com/docs/context/) for example views.

## Reuse a local inspection

Start `srijika live serve` from a marked project in the integrated terminal. Run **Srijika: Read Live Context** with a selector such as `file:src/App.tsx`. The compact answer opens in an unsaved JSON document. A missing session falls back to an independent inspection. Save source changes before reading again. Stop the session with Ctrl+C or `srijika live stop`.

### Product policy diagnostics

Open a folder containing a version 2 `srijika.rules.json`. **Problems** lists each saved violation under **Srijika Product**, with its code, source location and a suggested fix. Saving the policy or changing a source, test or owner folder reruns the check. Removing the policy clears its diagnostics. Nested projects have separate problem collections. The existing backend line limit remains independent.

Try `srijika policy . --json` to inspect effective rules. The [profile guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/PRODUCT-PROFILES.md) describes the seven presets and custom layout. Source checks do not execute project scripts or run the tests.
