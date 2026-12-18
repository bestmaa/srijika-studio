# Development setup

## Toolchain

The checked-in workspace currently uses:

- Node.js 22.23.4 or newer for the full workspace, including the documentation portal. The published CLI supports Node.js 22.13 or newer;
- pnpm 11.18.0, pinned by `packageManager`;
- TypeScript 6.0.3;
- React 19.2.8 and Vite 8.2.6; and
- Rust 1.97.1, pinned by `rust-toolchain.toml`.

Install the JavaScript workspace from WSL:

```bash
cd /path/to/srijika-studio
pnpm install --frozen-lockfile
```

Existing generated web projects have their own package manifests and lockfiles.
For the React/Vite starter, update Vite to 8.2.6 and refresh the lockfile with
the project's package manager. The starter also pins the transitive dependency
`semver` to 7.8.6. Run `pnpm why semver` to check existing projects and
`pnpm audit` to review the refreshed lockfile.
If the project uses the generated owner tests,
update Vitest and any installed Vitest coverage provider together to 4.1.12.
Run the project's build and owner tests after the update.

The MVP does not bundle a Node sidecar or download alternate Node versions. A future toolchain manager may do that for generated-project compilation; the current editor uses the Node/pnpm installation in the development environment.

## Exact Ubuntu/WSL native prerequisites

Tauri 2 on Linux needs WebKitGTK and native development libraries. The dialog plugin additionally reaches D-Bus through `libdbus-sys`. On this Ubuntu/WSL environment, install:

```bash
sudo apt-get update
sudo apt-get install -y \
  build-essential \
  curl \
  file \
  libayatana-appindicator3-dev \
  libdbus-1-dev \
  librsvg2-dev \
  libssl-dev \
  libwebkit2gtk-4.1-dev \
  libxdo-dev \
  patchelf \
  pkg-config \
  wget
```

Without `pkg-config` and `libdbus-1-dev`, `cargo check -p srijika-studio --locked` stops in the `libdbus-sys` build script. The other packages cover the Tauri/WebKitGTK Linux shell and bundling prerequisites.

## Browser editor and preview

```bash
pnpm dev
```

Vite binds to `0.0.0.0` on strict port 5173. Open:

- `http://localhost:5173/` for the editor; and
- `http://localhost:5173/preview` for the clean renderer preview.

The preview hydrates from same-origin localStorage and receives live updates through `BroadcastChannel`. Keep the editor and preview on the same origin. This development server is the current port-based browser preview; a packaged desktop loopback server is not implemented.

## Tauri desktop shell

After installing the native packages, WSLg can run the Linux desktop target:

```bash
pnpm tauri dev
```

The Tauri window loads the same React editor. Native Open/Save uses the system dialog plugin and narrow Rust commands; browser mode falls back to upload/download. Saved document paths must be absolute and end in `.json`.

Code-first projects are independent directories containing `srijika.config.json` and
an entry ending in the resolved UI suffix (canonical default `.ui.tsx`). The desktop shell can scan the project, open validated
locations in VS Code, and manage frozen pnpm install/run/build tasks. Browser mode
uses an in-memory project and cannot launch native editors or processes.

After a project is attached, **New UI** calls the narrow
`create_code_project_ui_source` boundary. Native code accepts only a PascalCase
route page below `src/pages` and atomically creates its required UI/Connector
pair. **New Feature** uses the ownership-aware structure scaffold below
`src/features/<feature>`. The retired `src/components` feature root is not exposed by
Studio. General source files are still created in VS Code.

Browser demos and detached sources use Studio's bundled compiler/renderer and do
not need a project's `node_modules`. An attached desktop project instead shows an
explicit **Start App** state, then embeds only the real managed Vite or Next.js runtime. UI
Source selection asks that runtime to render the matching required Connector, so
Provider, Hook, Store, Logic, API, CSS, and HMR behavior remain observable. Full
application tasks resolve the declared npm, pnpm, Yarn, or Bun executable from the host
environment. The nearest matching project-local or monorepo-root lockfile is authoritative,
and installation always uses that manager's immutable mode.

To check or build the entire Rust workspace after native setup:

```bash
cargo check --workspace --all-targets --all-features --locked
cargo test --workspace --all-features --locked
pnpm tauri build
```

## Cross-platform releases

WSL produces a Linux application, not a Windows executable. Windows and macOS artifacts must be built and signed on native runners. Use an older supported Linux/glibc baseline in release CI instead of publishing binaries built directly on Ubuntu 26.04.

A release Tauri application embeds the Vite-built editor assets, so Node is not required merely to launch and use that built editor. Node will become relevant inside Studio only when generated-project dependency installation and TSX compilation are added.
