# Srijika Studio bridge

`studio-bridge` is the authenticated local transport between the Srijika Studio desktop
process and external MCP clients. It transports versioned RPC envelopes. The Studio
frontend and document engine handle document behavior.

## Discovery and authentication

Studio writes `studio-bridge-v1.json` beneath Tauri's per-user local app-data directory.
Set `SRIJIKA_STUDIO_BRIDGE_DESCRIPTOR` to an absolute path when a launcher or test needs a
different location. The descriptor contains the ephemeral `http://127.0.0.1:<port>`
endpoint, a process-unique 256-bit bearer token, protocol/app versions, pid, instance id,
start time, and health path.

## Connecting different Studio and MCP releases

Releases using protocol `1.0` can share an explicit descriptor when their default filenames
differ. Set `SRIJIKA_STUDIO_BRIDGE_DESCRIPTOR` in both launch environments to the same
private, absolute file path, then restart Studio and the MCP client. For example, on Linux
run this in both shells before starting the processes.

```sh
export SRIJIKA_STUDIO_BRIDGE_DESCRIPTOR="$HOME/.local/share/studio.srijika.desktop/shared-bridge.json"
```

For a Windows client connecting to Studio in WSL, use the WSL network path to the same
file. An explicit descriptor takes precedence over discovery. The client still checks the
protocol version, loopback endpoint and authenticated process identity. After upgrading
both components, unset the override and restart both processes to return to discovery.

## Request authentication

Every request, including health, requires the bearer token.

```text
Authorization: Bearer <descriptor.token>
```

Do not log or copy the token into project files. On Unix the descriptor is written with
mode `0600`. On Windows its default location inherits the current user's LocalAppData ACL.

A client treats a descriptor as stale when authenticated health cannot be reached, or
when health's `instanceId`/`pid` differs from the descriptor. Shutdown removes the file
only when it still belongs to the current process, so an older instance cannot delete a
newer instance's descriptor.

## HTTP protocol 1.0

`GET /v1/health` reports process identity, app/protocol versions, frontend readiness, and
pending request count. It never returns the bearer token.

`POST /v1/rpc` accepts:

```json
{
  "protocolVersion": "1.0",
  "method": "srijika.getProjectSummary",
  "params": {}
}
```

The bridge generates a collision-resistant request id and emits the Tauri event
`srijika://bridge-rpc-request`. Once its listener is installed, the frontend invokes
`set_bridge_frontend_ready` with `{ "ready": true }`. It completes an event by invoking
`resolve_bridge_rpc` with one of these payloads:

```json
{
  "response": {
    "requestId": "<event request id>",
    "result": { "revision": 7 }
  }
}
```

```json
{
  "response": {
    "requestId": "<event request id>",
    "error": {
      "code": "revision_conflict",
      "message": "The document changed before the operation was applied."
    }
  }
}
```

The bridge has explicit header, body, concurrency, frontend-response, and total-request
limits. Responses use stable machine-readable error codes. A future incompatible wire
protocol must get a new descriptor filename and URL prefix; compatible additions remain
under protocol `1.0`.
