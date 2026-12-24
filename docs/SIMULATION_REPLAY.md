# Replay synthetic scenes and network events

Use the optional simulation runner exported by @srijika/mcp-server. The host
provides a trusted local adapter and a synthetic version 1 fixture. The
runner uses the scene ID and revision from srijika.scene.json and opens two
fresh engine sessions with the same seed, fixed tick duration and explicit
client identifiers. A stale or unresolved scene cannot produce a match.

## Run a recorded fixture

The fixture contains synthetic: true, scene, seed, tickMs, clients and
a contiguous tick sequence beginning at zero. Each tick provides inputs
and messages. Give inputs a unique order within the tick and use stable
client and entity IDs. Number messages uniquely per client. Omit deliverTick
for immediate delivery, specify a later tick for a delay, or set it to null
for a drop. Delivery beyond the recorded window is pending. The runner
delivers messages within each tick by client identifier, then sequence.
An adapter should use the application's normal ordering and reconnect
rules when applying those events.

```ts
import { runSimulationReplay, type ReplayFixture } from '@srijika/mcp-server';

const fixture: ReplayFixture = {
  version: 1,
  synthetic: true,
  scene: { id: 'warehouse', revision: reviewedSceneRevision },
  seed: 41,
  tickMs: 16,
  clients: ['local-player'],
  ticks: [
    { tick: 0, inputs: [{ client: 'local-player', order: 0, kind: 'connect' }], messages: [] },
    {
      tick: 1,
      inputs: [
        { client: 'local-player', order: 0, entity: 'player', kind: 'move', fields: { dx: 1 } },
      ],
      messages: [{ client: 'local-player', sequence: 1, kind: 'snapshot', deliverTick: null }],
    },
  ],
};
const report = await runSimulationReplay(projectRoot, fixture, localEngineAdapter);
```

The example assumes a scene named warehouse with a player entity. Replace
reviewedSceneRevision with the revision from your scene report. Use the
programmable replay fixture in the verification command below for a complete
worked adapter example.

## Implement an adapter

Supply a version 1 SimulationAdapter. Its open method receives the reviewed
scene identity, available entity IDs, clients, seed and tick duration. Create
a fresh instance on every call. Step applies the reviewed offline inputs
and delivered messages and returns a clock value, entity component state,
physics events, controller state, animation transitions and one network
snapshot per scheduled client. Use stable event IDs for same-tick collisions
and transitions. Close can release local resources. The runner imports no
project script and makes no network calls. Your host owns the adapter's
execution environment.

Use the supplied seed and virtual tick clock. Report an unsupported reason
when the engine relies on live networking, system time, an unseeded random
source or unobservable state. Unknown or invalid state never produces a match.
Array order in snapshots is normalized by stable IDs. State values are
compared exactly. The optional clockToleranceMs applies only to
the reported simulation clock and defaults to zero. Timing statistics are
real wall-clock observations and do not affect state equality.

A match reports the deterministic state digest and sampled tick timings.
When a nonzero clock tolerance is active, the digest excludes the clock and
the comparison still checks the clock against the selected tolerance.
A divergence reports the first tick and up to eight differences by default.
Set maxDifferences from 1 to 12. The runner reports one scalar difference or
a presence summary per path, and marks truncation. A matched digest is
evidence of repeatability for the selected fixture and adapters.

## Recording limits

Create fixtures from synthetic controls and network events. Replace
identities with test labels and retain only simulation values. Keep real
traffic, addresses, account details, chat text, credentials and production
captures out of input files. The fixture flag and validation enforce the
test contract, while the host reviews data provenance. A replay report
includes compact hashes, counts and bounded differences. Keep even synthetic
fixtures on a local test host when they represent private game mechanics.

Version 1 supports up to 64 synthetic clients and 2,000 ticks subject to an
aggregate input budget. Per-tick limits bound events, scalar fields and
state. For longer runs record a smaller reviewed window around the behavior.

## Reproduce the measurements

```sh
SRIJIKA_REPLAY_BENCHMARK=1 SRIJIKA_REPLAY_CLIENTS=50 pnpm exec vitest run --project unit tests/unit/simulation-replay.unit.test.ts
```

The warehouse fixture injects a dropped message, deferred delivery,
disconnect followed by reconnect and a collision that triggers an animation
transition. Two independent replay reports at each client count produced the
same state digest. Each injected divergence was identified at tick 8.
On Node.js 22.23.4 under WSL2 on a Ryzen 7 8700G, each matched run used 48
ticks.

| Synthetic clients | Tick p50 | Tick p95 | Maximum | Matched report | Divergence report |
| ----------------: | -------: | -------: | ------: | -------------: | ----------------: |
|                 1 |  0.12 ms |  0.22 ms | 0.29 ms |      614 bytes |         659 bytes |
|                10 |  0.36 ms |  0.67 ms | 1.01 ms |      616 bytes |         662 bytes |
|                50 |  0.91 ms |  1.61 ms | 2.05 ms |      618 bytes |         643 bytes |

The timing includes both adapter steps, bounded snapshot validation and
comparison during the matched run. It excludes fixture setup and scene
loading. These are synthetic workload observations.
