# Manage installed Go, Rust and Python modules

Native modules expose private operations for the authenticated host to call. The
CLI manages their source and registration at development time. The deployed
service uses its native runtime. Use [TypeScript lifecycle commands](MODULE-LIFECYCLE.md)
for projects with the managed TypeScript router.

| Target | Status and impact                                                  | Reviewed removal                                                                                                 | Reviewed ejection                                           | Enable or disable                 |
| ------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------- |
| Go     | Installed packages, ownership and callers                          | Delete the bundled package when the workspace has no known callers                                               | Transfer package ownership and leave host wiring in place   | The Go host controls dispatch     |
| Rust   | Installed modules, library registration and callers                | Delete bundled source and update the generated module index when the library and shared registration are managed | Transfer module ownership and keep its library registration | The Rust host controls dispatch   |
| Python | Installed packages, permissions, provider registration and callers | Delete bundled source and update package exports, permissions and provider wrappers                              | Transfer package ownership and keep its exports             | The Python host controls dispatch |

This matrix covers the native operations for `settings`, `file-upload`,
`notifications`, `reporting` and `inventory`. Built-in auth, roles and audit
remain managed. Billing and payroll are unavailable on the native targets.
`module status --json` includes a `lifecycle` capability map for the selected
native target. The `enabled` field describes installed membership. Check the
host to see which paths call the operations.

## Review a change

Run from the workspace root and include `--app api` for a workspace. For a
standalone API, use its directory and omit the app flag.

```sh
srijika module status --app api --json
srijika module impact remove settings --app api --json
srijika module remove settings --app api --dry-run --json
srijika module remove settings --app api --plan-id REVIEWED_ID --json
```

To keep using the module and maintain its source yourself, use `eject` in the
impact, preview and apply commands. Ejection changes the module lock and keeps
source, original hashes, dependencies and registration. Future managed
installs skip the ejected implementation. Keep a Go package, Rust `mod.rs` or
Python `__init__.py` available to callers and preserve the source notices.
Review `module install` to reinstall a removed module. Ejected modules stay
under project ownership.

Removal requires matching bundled files, with no installed dependents or known
local references. The scan checks Go imports even in platform-specific files,
Rust source and module paths, and Python source and provider references.
Untracked files in the package, ambiguous imports, dynamic loading patterns,
and custom Rust registration can require manual review. Stop the service and
concurrent writers before applying. Update callers in your project, check
external consumers separately, then rebuild and restart the native service.

A fresh plan reviews the host, current files, provider bindings and migration
history. A stale plan requires a new preview. Both operations preserve identity
declarations, provider manifests and implementations, resource declarations,
migration files and stored data. Python removes a generated wrapper only when
its owning operation is removed. Review any schema or provider changes separately.
