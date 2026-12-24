import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { digest } from './backend/impact.js';
import { disclosurePolicy } from './disclosure.js';
import { loadScene } from './scene.js';
import {
  fixtureValue,
  replayId,
  stableReplayValue,
  stateTree,
  stateValue,
  type ReplayFixture,
  type ReplayInput,
  type ReplayMessage,
  type ReplayScalar,
  type ReplaySceneRef,
  type ReplayState,
  type ReplayUnsupported,
} from './replay-model.js';

export { replayFixtureSchema } from './replay-model.js';
export type * from './replay-model.js';

export interface ReplayFrame {
  tick: number;
  timeMs: number;
  inputs: readonly ReplayInput[];
  messages: readonly ReplayMessage[];
}

type Awaitable<T> = T | Promise<T>;
export interface SimulationAdapter {
  id: string;
  version: 1;
  open(options: {
    scene: ReplaySceneRef;
    entities: readonly string[];
    clients: readonly string[];
    seed: number;
    tickMs: number;
  }): Awaitable<{
    step(frame: ReplayFrame): Awaitable<ReplayState>;
    close?(): Awaitable<void>;
  }>;
}

type AdapterSession = Awaited<ReturnType<SimulationAdapter['open']>>;
type Tree = ReturnType<typeof stateTree>;
type DifferenceValue = ReplayScalar | { kind: 'missing' | 'object' };
export interface ReplayDifference {
  path: string[];
  expected: DifferenceValue;
  actual: DifferenceValue;
}

export interface SimulationReplayOptions {
  clockToleranceMs?: number;
  maxDifferences?: number;
}

function sortedFields(input: ReplayInput | ReplayMessage) {
  return {
    ...input,
    ...(input.fields && { fields: stableReplayValue(input.fields) }),
  } as typeof input;
}
function schedule(fixture: ReplayFixture, entities: ReadonlySet<string>) {
  const clients = new Set(fixture.clients);
  const counters = { sent: 0, delivered: 0, delayed: 0, dropped: 0, pending: 0 };
  const seen = new Set<string>();
  const frames: ReplayFrame[] = fixture.ticks.map(({ tick, inputs }, index) => {
    if (
      tick !== index ||
      new Set(inputs.map((item) => item.order)).size !== inputs.length ||
      inputs.some(
        (item) =>
          !clients.has(item.client) || (item.entity !== undefined && !entities.has(item.entity)),
      )
    )
      throw new Error(
        'Replay ticks or input ordering do not match the selected scene and clients.',
      );
    return {
      tick,
      timeMs: tick * fixture.tickMs,
      inputs: [...inputs]
        .sort((a, b) => a.order - b.order)
        .map((row) => sortedFields(row) as ReplayInput),
      messages: [] as ReplayMessage[],
    };
  });
  fixture.ticks.forEach(({ tick, messages }) => {
    for (const message of messages) {
      const { client, sequence, deliverTick } = message;
      const key = client + ':' + sequence;
      if (
        !clients.has(client) ||
        seen.has(key) ||
        (typeof deliverTick === 'number' && deliverTick < tick)
      )
        throw new Error('Replay message identity or delivery tick is invalid.');
      seen.add(key);
      counters.sent++;
      if (deliverTick === null) {
        counters.dropped++;
        continue;
      }
      const due = deliverTick ?? tick;
      if (due > tick) counters.delayed++;
      const frame = frames[due];
      if (!frame) {
        counters.pending++;
        continue;
      }
      (frame.messages as ReplayMessage[]).push(sortedFields(message) as ReplayMessage);
      counters.delivered++;
    }
  });
  for (const frame of frames) {
    (frame.messages as ReplayMessage[]).sort((a, b) =>
      a.client < b.client ? -1 : a.client > b.client ? 1 : a.sequence - b.sequence,
    );
  }
  return { frames, counters };
}

function difference(
  left: Tree,
  right: Tree,
  clock: [number, number],
  tolerance: number,
  limit: number,
) {
  const changes: ReplayDifference[] = [];
  let truncated = false;
  const summary = (item: Tree | undefined): DifferenceValue =>
    item === undefined
      ? { kind: 'missing' }
      : item !== null && typeof item === 'object'
        ? { kind: 'object' }
        : item;
  if (Math.abs(clock[0] - clock[1]) > tolerance)
    changes.push({ path: ['clockMs'], expected: clock[0], actual: clock[1] });
  function walk(before: Tree | undefined, after: Tree | undefined, path: string[]) {
    if (isDeepStrictEqual(before, after)) return;
    if (changes.length >= limit) {
      truncated = true;
      return;
    }
    if (
      before &&
      after &&
      typeof before === 'object' &&
      typeof after === 'object' &&
      !Array.isArray(before) &&
      !Array.isArray(after)
    ) {
      for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
        walk(
          Object.hasOwn(before, key) ? before[key] : undefined,
          Object.hasOwn(after, key) ? after[key] : undefined,
          [...path, key],
        );
        if (truncated) return;
      }
    } else changes.push({ path, expected: summary(before), actual: summary(after) });
  }
  walk(left, right, []);
  return { changes, truncated };
}

function timing(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (percentile: number) =>
    sorted[Math.max(0, Math.ceil(sorted.length * percentile) - 1)] ?? null;
  return { samples: sorted.length, p50Ms: at(0.5), p95Ms: at(0.95), maxMs: sorted.at(-1) ?? null };
}

type Reason =
  | ReplayUnsupported
  | 'adapter-failed'
  | 'adapter-unavailable'
  | 'invalid-state'
  | 'unresolved-scene';
export async function runSimulationReplay(
  root: string,
  input: ReplayFixture,
  adapter: SimulationAdapter,
  options: SimulationReplayOptions = {},
) {
  const fixture = structuredClone(fixtureValue(input));
  const policy = await disclosurePolicy(root);
  const scene = await loadScene(root);
  const fixtureRevision = digest(JSON.stringify(stableReplayValue(fixture)));
  if (!policy.allowsText(JSON.stringify(fixture))) throw new Error('Replay fixture is withheld.');
  if (scene.id !== fixture.scene.id || scene.revision !== fixture.scene.revision)
    throw new Error('Scene revision changed. Review a fresh synthetic replay fixture.');
  const tolerance = options.clockToleranceMs ?? 0,
    limit = options.maxDifferences ?? 8;
  if (
    !Number.isFinite(tolerance) ||
    tolerance < 0 ||
    tolerance > fixture.tickMs ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 12
  )
    throw new Error(
      'Use a clock tolerance within one tick and between one and twelve differences.',
    );
  const entities = new Set(scene.entities.map(({ id }) => id));
  const clients = new Set(fixture.clients);
  const { frames, counters } = schedule(fixture, entities);
  const samples: number[] = [];
  const effects = createHash('sha256');
  let observedTicks = 0;
  type Divergence = { tick: number; differences: ReplayDifference[]; truncated: boolean };
  type Outcome =
    | { status: 'matched'; stateDigest: string }
    | { status: 'diverged'; divergence: Divergence }
    | { status: 'unsupported'; reason: Reason; tick: number | null };
  const result = (outcome: Outcome) => ({
    version: 1 as const,
    scene: fixture.scene,
    fixtureRevision,
    synthetic: true as const,
    adapter: replayId(adapter?.id) && policy.allowsText(adapter.id) ? adapter.id : null,
    plannedTicks: frames.length,
    observedTicks,
    clients: clients.size,
    tickMs: fixture.tickMs,
    clockToleranceMs: tolerance,
    delivery: counters,
    timing: timing(samples),
    ...outcome,
  });
  if (scene.issues.length)
    return result({ status: 'unsupported', reason: 'unresolved-scene', tick: null });
  if (
    !adapter ||
    !replayId(adapter.id) ||
    !policy.allowsText(adapter.id) ||
    adapter.version !== 1 ||
    typeof adapter.open !== 'function'
  )
    return result({ status: 'unsupported', reason: 'adapter-unavailable', tick: null });
  const setup = {
    scene: fixture.scene,
    seed: fixture.seed,
    tickMs: fixture.tickMs,
    entities: [...entities].sort(),
    clients: [...clients].sort(),
  };
  const sessions: AdapterSession[] = [];
  let currentTick: number | null = null;
  let outcome: Outcome | undefined;
  const unavailable = new Error('adapter-unavailable');
  try {
    sessions.push(await adapter.open(structuredClone(setup)));
    sessions.push(await adapter.open(structuredClone(setup)));
    const [first, second] = sessions;
    if (!first?.step || !second?.step || first === second) throw unavailable;
    for (const frame of frames) {
      currentTick = frame.tick;
      const start = performance.now();
      // Capture the first state before the second step can reuse a borrowed buffer or object.
      const rawA = await first.step(structuredClone(frame));
      const a = stateValue(rawA, entities, clients);
      const prepared = a && {
        tree: stateTree(a),
        clock: a.clockMs,
        unsupported: a.unsupported?.[0],
      };
      const b = stateValue(await second.step(structuredClone(frame)), entities, clients);
      if (!prepared || !b || !policy.allowsText(JSON.stringify([prepared.tree, b]))) {
        outcome = { status: 'unsupported', reason: 'invalid-state', tick: frame.tick };
        break;
      }
      const reason = prepared.unsupported ?? b.unsupported?.[0];
      if (reason) {
        outcome = { status: 'unsupported', reason, tick: frame.tick };
        break;
      }
      const next = stateTree(b);
      const { changes, truncated } = difference(
        prepared.tree,
        next,
        [prepared.clock, b.clockMs],
        tolerance,
        limit,
      );
      samples.push(performance.now() - start);
      observedTicks++;
      if (changes.length) {
        outcome = {
          status: 'diverged',
          divergence: { tick: frame.tick, differences: changes, truncated },
        };
        break;
      }
      effects.update(
        JSON.stringify([frame.tick, prepared.tree, ...(tolerance ? [] : [prepared.clock])]) + '\n',
      );
    }
    outcome ??= { status: 'matched', stateDigest: effects.digest('hex') };
  } catch (error) {
    outcome = {
      status: 'unsupported',
      reason: error === unavailable ? 'adapter-unavailable' : 'adapter-failed',
      tick: currentTick,
    };
  } finally {
    const done = await Promise.allSettled(
      [...new Set(sessions)].map((session) => Promise.resolve().then(() => session?.close?.())),
    );
    if (done.some((item) => item.status === 'rejected'))
      outcome = { status: 'unsupported', reason: 'adapter-failed', tick: currentTick };
  }
  if ((await loadScene(root)).revision !== fixture.scene.revision)
    throw new Error('Scene changed during replay. Review a fresh fixture.');
  return result(outcome);
}

export type SimulationReplayResult = Awaited<ReturnType<typeof runSimulationReplay>>;
