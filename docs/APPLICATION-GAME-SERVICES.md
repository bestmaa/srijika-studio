# Local application and game services

Choose any of six managed TypeScript modules. Each brings in `auth` and
uses the same signed-in sessions as the existing [service modules](MODULES.md).
They install private resources, editable routes and a typed fetch client.
The service catalog has no native implementations or dashboard pages for
these modules. No game engine, payment processor or delivery account is needed.

## Preview and install

From an initialized TypeScript API directory, preview one or several services.
For a workspace, add `--project ./shop --app api` to each command.

```sh
srijika features payments messaging subscriptions --json
srijika features leaderboard rewards lobby --json
```

Check the permissions, files, migration and provider notices. Use the
selection and `planId` from the preview you reviewed. For example, to install
just the game services, replace the placeholder below.

```sh
srijika features leaderboard rewards lobby --plan-id REVIEWED_ID
```

Preview again before applying a second selection. Installation writes
sources. Stop the API and follow the proposed setup command to review
database changes separately. Review server registration, restart the API,
and use [first-owner setup](MODULES.md) and separate test accounts.
The methods below live under `/api/_modules/<module>/`. Sign in through
the same origin. All POST requests use JSON.

## Application services

| Method                      | Who can use it      | Local behavior                                                                                                                             |
| --------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST payments/simulate`    | Owner               | Record a ticket, username, integer amount_minor from 1 to 100000000 and a three-letter uppercase currency. The status is always simulated. |
| `GET payments/mine`         | Signed-in customer  | Read up to 100 own payment events.                                                                                                         |
| `POST subscriptions/change` | Owner               | Submit a ticket, username, plan (basic or plus) and action (start or cancel). Cancel the active plan before starting another one.          |
| `GET subscriptions/mine`    | Signed-in customer  | Read the latest revision or null.                                                                                                          |
| `POST messaging/send`       | Signed-in sender    | Submit a ticket, recipient username and a message of up to 1,000 characters. The server sets the sender.                                   |
| `GET messaging/inbox`       | Signed-in recipient | Read up to 100 own messages. Render the body as text.                                                                                      |

The local adapters create no external transfers, renewals or deliveries.
They leave the billing ledger and notification inbox independent. Never
submit payment credentials. Each adapter accepts `local` or an unset
environment variable. Set `SRIJIKA_PAYMENTS`, `SRIJIKA_SUBSCRIPTIONS` or
`SRIJIKA_MESSAGING` to `off` to block new writes while keeping history
readable. Any other value also blocks writes. Restart after changing the
environment. A real provider requires an explicit project implementation
and separate review of credentials, consent and retries.

## Scores, rewards and rooms

| Method                    | Who can use it             | Server rule                                                                                         |
| ------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------- |
| `POST leaderboard/record` | Owner                      | Submit ticket, username and an integer between 0 and 1000000 in points.                             |
| `GET leaderboard/top`     | Signed-in player           | Read the best score per active username, ordered by points and then name, up to 50 players.         |
| `POST rewards/grant`      | Owner                      | Assign a ticket and a reward to a username. The server awards one unit for flare or five for prism. |
| `POST rewards/claim`      | Recipient                  | Supply only the grant ticket. One stored claim per ticket.                                          |
| `GET rewards/mine`        | Recipient                  | Read up to 100 grants and whether each has been claimed.                                            |
| `POST lobby/create`       | Signed-in player           | Set capacity from 2 to 8, including the host. The server returns a room code and private session.   |
| `POST lobby/join`         | Signed-in player with code | Take one available place or renew the current membership.                                           |
| `POST lobby/heartbeat`    | Active member              | Refresh a 60-second lease using code and session.                                                   |
| `POST lobby/disconnect`   | Active member              | Release only that member's place using code and session.                                            |
| `POST lobby/close`        | Active host                | Close the room and remove all its memberships using code and session.                               |

Use trusted server evidence to decide the score or grant before owner
submission. These routes enforce permission, bounds and uniqueness. The
project must verify game events or replays. Keep the owner session away
from players. The standings expose usernames to other signed-in accounts.

Share only the room code with invited players. Keep the session private.
Renew before expiry. The next successful room operation clears expired
memberships. A disconnected host may rejoin by code when a place is free.
Close finished rooms explicitly. There is no background cleanup, live
game-state transport, matchmaking or public room directory.

## Try the client

Each module owns `src/shared/modules/<name>/client.ts`. Copy the client alone
into the UI source tree or supply your own fetch function in a test. Use
this example from a signed-in, same-origin page after copying the lobby
client into the same directory.

```ts
import { lobby } from './client.ts';

const rooms = lobby();
const host = await rooms.create(2);
console.log(host.code);
const current = await rooms.heartbeat(host);
console.log(current.online, current.capacity);
await rooms.close(current);
```

## Retries and recovery

Use a stable ticket with 1 to 64 ASCII letters, digits, hyphens or
underscores per event. Tickets belong to the module, except message tickets
which belong to the sender. A matching retry returns the existing ID and
`repeated: true`. A changed event with the same key returns HTTP 409.
Reconcile the original ID before trying another ticket. Count only stored
claims when computing rewards. The client must never credit every response.

For a 401 sign in again. For a 403 check the actor. A missing recipient,
award or room can return 404. For a 409 check the current subscription,
lease, room capacity or ticket. On 503 check the adapter setting before
retrying. Keep local changes under version control. To pause one service,
review [disable and enable](MODULE-ACTIVATION.md) and restart. To remove
one, review [module removal](MODULE-LIFECYCLE.md). Stored resources and
migration history stay in place.

Run the service checks from the repository root.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/application-services.test.ts test/game-services.test.ts test/service-lifecycle.test.ts test/modules-compile.test.ts
```
