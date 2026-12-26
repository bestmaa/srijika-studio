# Self-hosted module registry v1

Choose a registry operator and obtain its HTTPS origin, registry ID and
Ed25519 public key through a trusted channel. Use a canonical origin without
a trailing slash. Only numeric loopback addresses may use plain HTTP for
local tests. Export the public key as base64 SPKI DER. For private access,
inject `SRIJIKA_REGISTRY_TOKEN` and the matching `SRIJIKA_REGISTRY_ORIGIN`
from the user's secret store. Keep credentials out of arguments and projects.

```sh
srijika module registry view @shop/orders --release 1.2.3 --origin "$ORIGIN" --registry-id shop --key "$KEY"
srijika module registry download @shop/orders --release 1.2.3 --origin "$ORIGIN" --registry-id shop --key "$KEY" --sha256 "$PIN" --out orders.sjm
srijika module install orders.sjm --sha256 "$PIN" --dry-run
```

Review the signed version and digest before setting `PIN`. Viewing never
downloads a package. Downloading validates the complete archive and creates
a new file. Review source, permissions and migrations before a separate
[local installation](LOCAL-MODULE-ARCHIVES.md). These commands execute no
package scripts. No request redirects or tries a public mirror.

## Implement the service

Use GET and respond with HTTP 200 for success. Validate access to each route
independently, including the archive. Use the Authorization Bearer header
when needed. Reject unauthorized requests without disclosing private names.

- `/registry/discovery` returns `{"schemaVersion":1,"registryId":"shop"}`.
- `/registry/v1/metadata?name=%40shop%2Forders&version=1.2.3` returns
  `{"payload":"...","signature":"..."}`. Encode both fields as standard
  base64. Sign the original UTF-8 JSON payload bytes with Ed25519 before
  encoding. The payload contains only `schemaVersion` (1), `registryId`,
  `name`, `version`, `sha256` (lowercase hex), `bytes` (positive integer),
  `expiresAt` (Unix milliseconds, at most 24 hours ahead) and `revoked`
  (boolean). A multitenant registry may also sign `namespace`, a stable
  lowercase 64-character hex identifier for a tenant's independent pins.
  Keep it stable across credential rotation. Preserve every exact pin and serve signed revocation metadata
  for withdrawn releases. Never replace bytes for an existing version.
- `/registry/v1/archive` accepts the same query plus `sha256`. Return
  the raw, exact archive from `srijika module pack`. Limit responses to
  16 KiB for JSON and 36 MiB for archives. Each request has 15 seconds.

## Cache and compatibility

Online access always requests fresh metadata. Use `--cache only` explicitly
to read previously downloaded bytes without a network. For a private download,
keep the same origin-bound token available for cache selection. No token is sent
in this mode. A new credential requires one online refresh. Metadata and content
are reverified on reuse. Offline clients cannot learn of a new revocation
until refresh or expiry. Observed revocations stay blocked for that origin,
registry, signing key, signed namespace, module and version. A revoked package already installed remains
local. Review affected projects and arrange removal separately.

The current OS account owns the cache in `~/.srijika-network`. Use private
home-directory permissions, especially on Windows. Delete stale `.archive`
files there to recover space. Preserve signed metadata and revocation markers.
Account separation requires different OS users.

Run `pnpm --filter @srijika/developer-engine exec vitest run test/module-registry.test.ts`
for the compatibility suite. Its static HTTP store and authenticated service
use independent keys and sockets. To exercise another implementation, reuse
the conformance checks with its origin, key, seeded archive and revocation
control. Include the negative cases for expiry, mismatched content and access.
