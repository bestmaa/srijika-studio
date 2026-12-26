# Connect an API checkout

Working locally requires no connection. Pair only a checkout you control.
Choose the full project or service workspace root and its default API. Obtain
the trusted HTTPS origin and exact organization and project IDs from the
owner. Use a private OS account and keep the home directory outside the checkout.

```sh
srijika module connect --project shop --origin https://example.org --organization ORG --project-id PROJECT --scope inventory
srijika module device approve --project shop
srijika module device status --project shop
srijika module device sync --project shop
srijika module disconnect --project shop
```

After `connect`, open the displayed URL in your browser. Check the origin,
sign in, compare the short code with the CLI and review the organization,
project, requested scope and expiry. Decline unexpected requests. After
accepting, run `device approve` on the same checkout within the code lifetime.
Only this checkout can exchange its private code. A different organization,
project or scope invalidates the approval. Disconnect before changing scope.

## What leaves the checkout

Pairing sends only the selected IDs and scope, then exchanges the private
one-use code over HTTPS. Status verifies the grant. **Sync is explicit.**
It sends the backend target, a single source revision digest, supported
bundled installs and installed names, versions, enabled and ejected flags,
dependencies, declared permission IDs and compatible actions. Managed
TypeScript routes can report canonical IDs such as `inventory.read` and
`inventory.write`. Role names and native owner checks stay local. These
IDs describe the routes and do not grant the connection access to them.
The service receives no local filenames, source, customer records, SQL,
environment variables or project credentials. Device credentials travel
only as authorization to the selected service.

The `inventory` scope supports status and sync. Choose `actions` only to
review queued changes or explicitly use a device for registry access. Add
`--project shop --device CONNECTION_ID` to the [registry command](MODULE-REGISTRY.md)
with the same origin and no environment token. The service checks registry
access separately. Pairing alone never installs or executes a module.

## Disconnect or recover

A pending code expires within 15 minutes. The private device record lives
under `~/.srijika-network`, keyed by canonical checkout path and filesystem
identity. Do not copy it, share it or include it in project backups. A
different or replaced checkout requires new consent. Keep the directory
owner-only with Windows ACLs or POSIX mode 0700.

A status of `unverified` means the service could not confirm the grant.
A network outage, changed grant or revocation can cause this. Network work
stops. Local plans and local archives remain available. Disconnect removes
the local record even offline. When `revoked` is false or the device is lost,
sign in from another device and revoke the connection in project settings.
Discard any pending browser request. Reconnect and sync to share a fresh
revision after a grant expires or a checkout moves.

## Service contract

All calls use JSON POST under `/api/connector/v1/`, same origin, no redirects.
Success returns HTTP 200 with at most 16 KiB. Times are Unix milliseconds.

- `start` accepts `organizationId`, `projectId`, `scope` and returns
  `deviceCode`, `userCode`, `expiresAt`. The browser path is
  `/connect?code=USER_CODE`. Bind consent to these fields.
- `exchange` accepts `deviceCode` once and returns the grant plus `token`.
  The grant contains the original selection, `connectionId` and `expiresAt`.
  Use independent random base64url secrets of at least 32 characters.
- Subsequent requests use Bearer authentication and a JSON `connectionId`.
  Recheck membership and scope on each request. `status` returns the grant.
  `sync` adds the approved `inventory` object to the request. `disconnect`
  revokes the token. Both acknowledge success with `{"ok":true}`.
