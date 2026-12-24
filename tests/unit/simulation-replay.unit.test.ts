import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadScene } from '../../packages/developer-engine/src/scene';
import {
  runSimulationReplay,
  type ReplayFixture,
  type ReplayFrame,
  type ReplaySceneRef,
  type ReplayState,
  type SimulationAdapter,
} from '../../packages/developer-engine/src/simulation-replay';

let root: string, scene: ReplaySceneRef;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'simulation-replay-')));
  await writeFile(
    join(root, 'srijika.scene.json'),
    JSON.stringify({
      version: 1,
      id: 'warehouse',
      entities: [{ id: 'ball' }, { id: 'wall' }],
      assets: [],
    }),
  );
  const loaded = await loadScene(root);
  scene = { id: loaded.id, revision: loaded.revision };
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

function fixture(clientCount: number, count = 6): ReplayFixture {
  const clients = Array.from({ length: clientCount }, (_, index) => 'peer-' + (index + 1));
  return {
    version: 1,
    synthetic: true,
    scene,
    seed: 41,
    tickMs: 16,
    clients,
    ticks: Array.from({ length: count }, (_, tick) => {
      const inputs: ReplayFixture['ticks'][number]['inputs'] = [];
      if (tick === 0)
        inputs.push(...clients.map((client, order) => ({ client, order, kind: 'connect' })));
      else if (tick === 2) inputs.push({ client: clients[0]!, order: 0, kind: 'disconnect' });
      else if (tick === 3) inputs.push({ client: clients[0]!, order: 0, kind: 'connect' });
      else
        inputs.push({
          client: clients[tick % clientCount]!,
          order: 0,
          kind: 'move',
          entity: 'ball',
          fields: { dx: 1 },
        });
      return {
        tick,
        inputs,
        messages: clients.map((client, index) => ({
          client,
          sequence: tick + 1,
          kind: 'snapshot',
          fields: { frame: tick },
          ...(tick === 1 && { deliverTick: index === 0 ? 3 : null }),
          ...(tick === count - 1 && index === 0 && { deliverTick: count + 1 }),
        })),
      };
    }),
  };
}

function engine(
  options: {
    capture?: (run: number, frame: ReplayFrame, snapshot: ReplayState) => void;
    drift?: number;
    mismatch?: number;
    many?: boolean;
    unsupported?: boolean;
  } = {},
): SimulationAdapter {
  let opens = 0;
  return {
    id: 'synthetic-warehouse',
    version: 1,
    open({ seed, clients }) {
      const run = opens++;
      let x = seed % 5;
      let transition = 'idle';
      const connected = new Set<string>();
      const sequence = new Map<string, number>();
      return {
        step(frame) {
          for (const input of frame.inputs) {
            if (input.kind === 'connect') connected.add(input.client);
            else if (input.kind === 'disconnect') connected.delete(input.client);
            else if (input.kind === 'move') x += Number(input.fields?.['dx'] ?? 0);
          }
          for (const message of frame.messages) {
            const previous = sequence.get(message.client) ?? 0;
            if (connected.has(message.client) && message.sequence > previous)
              sequence.set(message.client, message.sequence);
          }
          const collision = frame.tick === 2;
          const next = collision ? 'impact' : 'move';
          const snapshot: ReplayState = {
            clockMs: frame.timeMs + (run ? (options.drift ?? 0) : 0),
            entities: [
              {
                id: 'ball',
                components: {
                  transform: { x: x + (run && frame.tick === options.mismatch ? 1 : 0), y: 0 },
                },
              },
              { id: 'wall', components: { transform: { x: 5, y: 0 } } },
            ],
            physics: collision ? [{ id: 'touch-wall', kind: 'contact', a: 'ball', b: 'wall' }] : [],
            controllers: clients.map((client) => ({
              client,
              entity: 'ball',
              fields: { connected: connected.has(client) },
            })),
            animation:
              next !== transition
                ? [{ id: 'motion', entity: 'ball', from: transition, to: next }]
                : [],
            network: clients.map((client) => ({
              client,
              connected: connected.has(client),
              lastSequence: sequence.get(client) ?? null,
              fields: {},
            })),
            ...(options.unsupported && { unsupported: ['live-network'] }),
          };
          if (run) {
            snapshot.entities.reverse();
            snapshot.network.reverse();
            snapshot.controllers.reverse();
            if (options.many && frame.tick === options.mismatch)
              for (const item of snapshot.network) item.fields['mutation'] = true;
          }
          transition = next;
          options.capture?.(run, frame, snapshot);
          return snapshot;
        },
      };
    },
  };
}

it('repeats seeded physics, controller, animation and network state with deterministic delivery and reconnects', async () => {
  const observed: { frame: ReplayFrame; snapshot: ReplayState }[] = [];
  const input = fixture(3);
  const first = await runSimulationReplay(
    root,
    input,
    engine({
      capture: (run, frame, snapshot) => {
        if (!run) observed.push({ frame, snapshot });
      },
    }),
  );
  expect(first.status).toBe('matched');
  expect(first).toMatchObject({
    observedTicks: 6,
    plannedTicks: 6,
    synthetic: true,
    delivery: { sent: 18, delivered: 15, delayed: 2, dropped: 2, pending: 1 },
  });
  expect(observed[2]?.snapshot).toMatchObject({
    physics: [{ a: 'ball', b: 'wall', kind: 'contact' }],
    animation: [{ from: 'move', to: 'impact' }],
    network: [
      { client: 'peer-1', connected: false, lastSequence: 1 },
      { client: 'peer-2', connected: true, lastSequence: 3 },
      { client: 'peer-3', connected: true, lastSequence: 3 },
    ],
  });
  expect(observed[1]?.frame.messages).toEqual([]);
  expect(
    observed[3]?.frame.messages
      .filter((item) => item.client === 'peer-1')
      .map((item) => item.sequence),
  ).toEqual([2, 4]);
  expect(observed[3]?.snapshot.network[0]).toMatchObject({
    client: 'peer-1',
    connected: true,
    lastSequence: 4,
  });
  const again = await runSimulationReplay(root, input, engine());
  if (first.status !== 'matched' || again.status !== 'matched')
    throw new Error('Expected repeatable fixture.');
  expect(again.stateDigest).toBe(first.stateDigest);
  expect(again.fixtureRevision).toBe(first.fixtureRevision);
});

it('reports the first divergent tick and truncates large state differences', async () => {
  const result = await runSimulationReplay(root, fixture(12), engine({ mismatch: 4, many: true }), {
    maxDifferences: 2,
  });
  expect(result).toMatchObject({
    status: 'diverged',
    observedTicks: 5,
    divergence: {
      tick: 4,
      truncated: true,
      differences: [
        { path: ['entities', 'ball', 'transform', 'x'], expected: 3, actual: 4 },
        {
          path: ['network', 'peer-1', 'fields', 'mutation'],
          expected: { kind: 'missing' },
          actual: true,
        },
      ],
    },
  });
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(2048);
});

it('applies clock tolerance only to the reported clock and marks unsupported state explicitly', async () => {
  expect(await runSimulationReplay(root, fixture(2), engine({ drift: 0.5 }))).toMatchObject({
    status: 'diverged',
    divergence: { tick: 0, differences: [{ path: ['clockMs'], expected: 0, actual: 0.5 }] },
  });
  expect(
    await runSimulationReplay(root, fixture(2), engine({ drift: 0.5 }), { clockToleranceMs: 0.5 }),
  ).toMatchObject({ status: 'matched' });
  expect(
    await runSimulationReplay(root, fixture(2), engine({ drift: 0.5, mismatch: 3 }), {
      clockToleranceMs: 0.5,
    }),
  ).toMatchObject({ status: 'diverged', divergence: { tick: 3 } });
  expect(await runSimulationReplay(root, fixture(2), engine({ unsupported: true }))).toMatchObject({
    status: 'unsupported',
    reason: 'live-network',
    tick: 0,
  });
});

it('rejects stale scenes and invalid or private fixture input before opening an adapter', async () => {
  const installed = engine();
  const open = vi.spyOn(installed, 'open');
  const previous = fixture(2);
  const outdated = { ...previous, scene: { ...scene, revision: '0'.repeat(64) } };
  await expect(runSimulationReplay(root, outdated, installed)).rejects.toThrow(/revision changed/);
  previous.ticks[1]!.messages[0]!.deliverTick = 0;
  await expect(runSimulationReplay(root, previous, installed)).rejects.toThrow(/delivery tick/);
  const privateInput = fixture(2);
  privateInput.ticks[0]!.inputs[0]!.fields = { email: 'specific-user' };
  await expect(runSimulationReplay(root, privateInput, installed)).rejects.toThrow(
    /Invalid replay fixture/,
  );
  expect(open).not.toHaveBeenCalled();
});

it('measures repeated and divergent local simulations at configurable client counts', async () => {
  const full = !!process.env['SRIJIKA_REPLAY_BENCHMARK'];
  const clientCount = Number(process.env['SRIJIKA_REPLAY_CLIENTS'] ?? '50');
  expect(Number.isSafeInteger(clientCount) && clientCount >= 1 && clientCount <= 64).toBe(true);
  const counts = full ? [...new Set([1, 10, clientCount])] : [clientCount];
  for (const clients of counts) {
    const input = fixture(clients, full ? 48 : 12);
    const first = await runSimulationReplay(root, input, engine());
    const second = await runSimulationReplay(root, input, engine());
    const stopped = await runSimulationReplay(root, input, engine({ mismatch: 8 }));
    if (first.status !== 'matched' || second.status !== 'matched' || stopped.status !== 'diverged')
      throw new Error(JSON.stringify({ first, second, stopped }));
    expect(second.stateDigest).toBe(first.stateDigest);
    expect(stopped.divergence.tick).toBe(8);
    expect(first.clients).toBe(clients);
    if (full)
      console.log({
        clients,
        ticks: first.observedTicks,
        repeatsMatched: 2,
        expectedTick: 8,
        actualTick: stopped.divergence.tick,
        timing: first.timing,
        matchedBytes: Buffer.byteLength(JSON.stringify(first)),
        divergenceBytes: Buffer.byteLength(JSON.stringify(stopped)),
      });
  }
}, 30000);
