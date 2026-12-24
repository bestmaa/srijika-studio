# Release a backend across four targets

Srijika 0.20.0 keeps TypeScript and Hono as the default and supports Go, Rust and Python. [Strict workspace checks](STRICT-WORKSPACES.md) combine ownership checks with the selected compiler or type checker. [Review the resource workflow](RESOURCE-WORKFLOW.md) before writing generated files.

For Python, use a direct worker, a standalone WSGI host, ASGI or an optional FastAPI mount. A custom adapter can connect another library to the same dispatcher. Existing TypeScript projects can keep their source, client and database. Rehearse the [upgrade from 0.11.0 or 0.12.0](BACKEND_UPGRADE.md) before changing the server or the schema.

Use the [Python guide](BACKEND_PYTHON_PATHS.md) to choose the host and dependencies. The [Python trial](BACKEND_PYTHON_RESTAURANT.md) covers interruption and rollback. The [measurements](BACKEND_PYTHON_BENCHMARKS.md) describe the benchmark setup and its limits.

A candidate becomes a verified distribution only after the public checks below pass. See the [backend guide](BACKEND_PATHS.md) for choosing a target, [measurements](BACKEND_BENCHMARKS.md) for the reference workload and [restaurant exercise](BACKEND_RESTAURANT.md) for switching a live session between hosts.

## Version and platform matrix

| Component                                           | Version or environment                                    | Scope                                                                                                                                                     |
| --------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI, create launcher, MCP server and mobile tooling | One matching npm version                                  | Node.js 22.13.0 minimum for the packages. Release CI also checks Node 24. The mobile package is separate from the backend generators.                     |
| Release build                                       | Linux x86-64, Node.js 24, npm 12.0.2, pnpm 11.18.0        | Use a clean checkout and a non-root account. Workspace development also supports Node.js 22.23.4.                                                         |
| TypeScript server                                   | Hono on Node.js, embedded SQLite or PGlite, or PostgreSQL | The independent adapter suite reports optional capabilities separately.                                                                                   |
| Rust server                                         | Rust 1.97.1, Axum and Tokio starter                       | Build on Linux with the pinned toolchain. Ship the executable, required libraries, trust store and service configuration.                                 |
| Go server                                           | Go 1.25 or later, tested locally with 1.26.8              | The default starter uses net/http. SQLite builds require CGO and a C compiler. The PostgreSQL image uses a standalone binary.                             |
| Python server                                       | Python 3.11+, SQLite 3.37+ or PostgreSQL                  | For the Linux release checks use Python with venv and pip, Uvicorn 0.58.0, FastAPI 0.168.1, Psycopg 3.3.10 with binary wheels and psycopg_pool 3.3.4.     |
| Storage and containers                              | PostgreSQL 18, Docker on Linux                            | The exercises use temporary databases, Linux host networking and read-only containers. Install PostgreSQL server tools, OpenSSL headers and a C compiler. |
| Editor                                              | Matching VSIX, VS Code 1.100.0 on Linux x86-64            | The isolated extension host uses Xvfb, xauth and a D-Bus session. Windows path checks run separately.                                                     |

Native API processes do not require Node.js. Source generation, the editor, the CLI, MCP and separate server-rendered dashboards have their own dependencies. The image checks cover the two PostgreSQL Orders examples. Build and verify your own application on its deployment platform. These checks make no claim about other architectures or a production traffic target. A custom action needs an implementation in the chosen language. Python is optional for users of the other targets. The standard library is sufficient for a direct Python worker or the SQLite WSGI example. ASGI needs a server. PostgreSQL needs a driver and connection pool. Custom routes that bypass the dispatcher must implement their own checks.

## Prepare and test the candidate

Start with the coordinated version change on a review branch. Keep the previous release archives and database backups. Review the exact dependency changes and use the frozen lockfile for verification. Run the following from the checkout root with access to the public registries, Docker and local loopback ports.

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium
export RUSTUP_TOOLCHAIN="$(rustup show active-toolchain | cut -d' ' -f1)"
export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"
export SRIJIKA_TEST_GO=1 SRIJIKA_TEST_RUST=1
export SRIJIKA_RELEASE_PYTHON="$(command -v python3)"
version=$(node -p "require('./packages/cli/package.json').version")
export RELEASE_TAG="v$version"
pnpm test:inspection
pnpm release:build
pnpm release:verify
pnpm release:pack
export SRIJIKA_RELEASE_SHA256="$(sha256sum release-bundles/npm/artifacts.json | cut -d' ' -f1)"
pnpm --filter @srijika/portal build
pnpm release:guides candidate
pnpm --filter srijika-language-support build
pnpm --filter srijika-language-support test
pnpm test:orders-compat
pnpm release:consumer images
pnpm release:consumer candidate
out="$(mktemp -d)"
pnpm release:editor candidate "$out" "$version"
```

Keep the original manifest digest in the release record. Recomputing the expected value after changing an archive defeats the comparison. The npm release workflow passes the original digest between jobs. Its regression step also runs the migration, permission, graph and restaurant schema suites with PostgreSQL enabled.

- **Packages.** The manifest records SHA-256 and npm SHA-512 integrity for each tarball. A fresh installation uses all four archives with install scripts disabled. It checks the launchers, the mobile scaffold, MCP ownership for each target and a third-party adapter.
- **Services.** The consumer runs architecture checks, the default Hono setup, managed and hybrid Go and Rust, upgrades and rollbacks from 0.11.0 and 0.12.0, the guide examples, three browser sessions and the restaurant workflow. Verify the last reconciliation reports seven payments, 17,500 cents and ten portions.
- **Python.** Use an absolute interpreter path for `SRIJIKA_RELEASE_PYTHON` or let the check use `python3`. Both candidate and published checks require Python. The test installs wheels in temporary environments. Verify the plain profile without FastAPI, a third-party adapter, a worker and one client reading the same record across WSGI, ASGI and FastAPI. The separate PostgreSQL trial must pass after a checkout interruption and a return to the previous host. Expect four receipts, 10,000 cents and 16 portions. A missing or skipped trial fails verification.
- **Images.** Each image uses generated code checked against the installed CLI. Check the executable, certificates, non-root user, read-only filesystem, role denials, private fields, readiness failure and recovery. A skipped container case fails this gate.
- **Editor.** The editor check packages a VSIX, records the archive checksum and hashes the installed files. An isolated host verifies activation, line limits, repairs and import diagnostics. Keep the archive, checksum and candidate report together. Use a fresh output directory for another attempt. On hosted Linux runners the workflow verifies the official VS Code 1.100.0 Debian package, extracts it under a temporary directory in `/opt` and checks its bundled sandbox permissions. It does not run package installation scripts or change system policy. For a local editor with the same version, set `SRIJIKA_VSCODE_DIR` to the directory containing `bin/code` and `code`.

## Rollout order

1. Merge prerequisites in order. Review the candidate commit, release notes, support limits and checksums. Finish the read-only release workflow on the exact commit before public distribution.
2. Upload the tested VSIX through the publisher account. Check the [extension listing](https://marketplace.visualstudio.com/items?itemName=srijika.srijika-language-support) and run the published editor check. Archive signing can change the envelope. Every installed payload file must match.
3. Deploy the same commit to the portal. Check the homepage version and the guide text and links. Keep the previous build available for recovery.
4. Publish the matching GitHub release with the verified tarballs, VSIX and checksums. The protected npm job checks the candidate digest before publishing the exact archives in dependency order. A retry accepts an existing version only if its integrity matches.
5. Verify all public downloads. Keep the release issue open until the installed version, registry integrity, Marketplace contents and public guides match. Record any failure in a separate issue with the version, platform, failing check and a redacted log.

## Verify public distribution

npm may accept a publish request before every registry endpoint serves the new version. An older `latest` tag and a missing archive can clear at different times. The public consumer waits up to ten minutes in total, checking only pending packages at 15-second intervals. It retries an older stable listing and HTTP 404 responses for the listing or archive. Check the package name and elapsed time in the consumer log. A different digest, an unexpected download address or a newer release requires investigation.

If the wait expires, compare each package with `release-bundles/npm/artifacts.json` from the approved build. For example, run `npm view @srijika/cli@latest version dist.integrity` and `npm view "@srijika/cli@$version" version dist.integrity`. Check the other three packages as well. Once the tags and downloads agree, repeat `pnpm release:consumer published` and rerun only the public verification job on the original release. Keep publication paused on any discrepancy.

Use the same checkout, manifest digest, editor directory and version from the candidate run. The final workflow job repeats these checks without publication credentials.

```bash
pnpm release:editor published "$out" "$version"
pnpm release:guides
pnpm release:consumer published
```

The guide check compares the homepage release link and the [selected guide articles](../tests/e2e/release-guides.ts) with the local build. It checks headings, text and links, including the workspace upgrade guide and the references it uses. The consumer requires the exact version under each npm latest tag, verifies the downloaded bytes, installs them into a new directory and repeats the service exercises. A stale mirror or a partial deployment fails the check. Recheck propagation before deciding whether to publish a fix.

## Roll back safely

Stop expanding traffic on any mismatch. Drain writers, preserve the failing logs and restore the previous application, static files, service configuration and client together. Check migration history before routing traffic back. For a runtime-only swap, the schema and migration checksums must remain unchanged. Follow the [Go return path](BACKEND_GO_ROLLOUT.md) or the [Rust recovery steps](BACKEND_RUST_ROLLOUT.md). For [Python](BACKEND_PYTHON_RESTAURANT.md), restore the previous upstream and interpreter environment together. Repeat the saved client request with both an active session and a denied role. If a schema change is incompatible, keep writes stopped and use the reviewed database recovery plan.

Pin consumers to the previous exact npm versions and restore the previous portal build. Install the archived VSIX in an isolated profile first. Recheck login, denial of a forbidden operation, data totals and the saved client. Published versions are immutable. Use a new coordinated patch for a correction. Avoid overwriting a different archive or retrying the publish job to fix a website deployment.
