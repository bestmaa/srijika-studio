# Use a resource API from a separate app

Run `pnpm srijika backend export apps/api` after compiling the repository CLI. The command reports a content-addressed directory under the API app's `.srijika/generated/contracts`. Copy its four files together to the consumer's repository or publish them as a versioned artifact. The consumer needs the service origin and credentials issued for that application.

| File            | Contents                                                                   |
| --------------- | -------------------------------------------------------------------------- |
| `contract.json` | Enabled operations, policies, public fields and query capabilities         |
| `openapi.json`  | OpenAPI 3.1 paths, parameters, input shapes, response envelopes and errors |
| `client.mjs`    | Dependency-free client using Fetch                                         |
| `client.d.mts`  | TypeScript declarations for the exported resource methods                  |

```js
import { createClient } from './contracts/client.mjs';

const api = createClient({
  baseUrl: 'https://api.example.com',
  headers: () => ({ Authorization: 'Bearer ' + getSessionToken() }),
});
const { data, page } = await api.orders.list({ query: { limit: 20 } });
```

The server supplies the authentication scheme and binds each named policy. The OpenAPI operation includes the required policy identifier. A separately hosted browser app also needs a deployment-specific cross-origin policy. A same-origin app can use its current origin. Request an operation through its generated method. Failed calls throw an error with the HTTP status. Private fields and disabled operations are omitted.

To compare versions, keep the earlier artifact under the API project root and pass its `contract.json` to `backend export --previous <path>`. The command reports operations affected by removed fields, stricter inputs or changed routes and policies. It returns a nonzero exit code for breaking changes. The comparison identifies contract impact for external consumers. Source-level impact requires a registered consumer in the workspace.
