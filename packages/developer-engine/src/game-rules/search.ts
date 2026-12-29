import type { GameLevel } from './manifest.js';
import {
  gameInputs,
  initialGameState,
  isGameWon,
  neighbor,
  replayGame,
  gameStepper,
  type GameInput,
  type GameState,
} from './runtime.js';

export interface GameSearchOptions {
  algorithm?: 'bfs' | 'astar';
  maxStates?: number;
}

interface Entry {
  state: GameState;
  priority: number;
  key: string;
  parent?: Entry;
  input?: GameInput;
}

function distance(level: GameLevel, a: number, b: number) {
  return (
    Math.abs((a % level.width) - (b % level.width)) +
    Math.abs(Math.floor(a / level.width) - Math.floor(b / level.width))
  );
}

// Ignore walls and locks. An ordered route must visit every waypoint in sequence.
// For free order, even the longest single-light detour is a lower bound.
function estimate(level: GameLevel, state: GameState) {
  const { cell, lights } = state;
  if (level.objective === 'collect-in-order') {
    let cost = 0,
      at = cell;
    for (const next of lights) {
      cost += distance(level, at, next);
      at = next;
    }
    return cost + distance(level, at, level.goal);
  }
  let bound = distance(level, cell, level.goal);
  for (const light of lights)
    bound = Math.max(bound, distance(level, cell, light) + distance(level, light, level.goal));
  return bound;
}

class Frontier {
  private entries: Entry[] = [];
  private head = 0;
  constructor(private readonly heuristic: boolean) {}
  push(entry: Entry) {
    const queue = this.entries;
    let index = queue.push(entry) - 1;
    if (!this.heuristic) return;
    while (index) {
      const parent = (index - 1) >> 1;
      if (queue[parent]!.priority <= entry.priority) break;
      queue[index] = queue[parent]!;
      index = parent;
    }
    queue[index] = entry;
  }
  pop() {
    const queue = this.entries;
    if (!this.heuristic) return queue[this.head++];
    const first = queue[0];
    const last = queue.pop();
    if (last && queue.length) {
      let parent = 0;
      while (parent * 2 + 1 < queue.length) {
        let child = parent * 2 + 1;
        if (child + 1 < queue.length && queue[child + 1]!.priority < queue[child]!.priority)
          child++;
        if (last.priority <= queue[child]!.priority) break;
        queue[parent] = queue[child]!;
        parent = child;
      }
      queue[parent] = last;
    }
    return first;
  }
}

function route(end: Entry) {
  const steps: GameInput[] = [];
  for (let item = end; item.parent; item = item.parent) steps.push(item.input!);
  return steps.reverse();
}

export function search(level: GameLevel, options: Required<GameSearchOptions>) {
  const astar = options.algorithm === 'astar';
  const frontier = new Frontier(astar);
  const step = gameStepper(level);
  const best = new Map<string, Entry>();
  let expanded = 0,
    queued = 0;
  function offer(state: GameState, parent?: Entry, input?: GameInput) {
    const key = state.cell + '|' + state.lights.join(',') + '|' + state.keys.join(',');
    if ((best.get(key)?.state.moves ?? Infinity) <= state.moves) return true;
    if (queued >= options.maxStates) return false;
    const entry = {
      state,
      key,
      priority: state.moves + (astar ? estimate(level, state) : 0),
      ...(parent && { parent }),
      ...(input && { input }),
    };
    best.set(key, entry);
    frontier.push(entry);
    queued++;
    return true;
  }
  function finish(status: 'solved' | 'limit' | 'unreachable', moves: GameInput[] = []) {
    const turns = moves.filter((step, index) => index > 0 && step !== moves[index - 1]).length;
    const difficulty =
      status === 'solved'
        ? {
            steps: moves.length,
            turns,
            detour: moves.length - distance(level, level.start, level.goal),
          }
        : null;
    return { status, moves, difficulty, visited: best.size, expanded, queued };
  }
  if (!offer(initialGameState(level))) return finish('limit');
  for (let entry = frontier.pop(); entry; entry = frontier.pop()) {
    if (best.get(entry.key) !== entry) continue;
    expanded++;
    if (isGameWon(level, entry.state)) {
      const moves = route(entry);
      const replay = replayGame(level, moves);
      if (!isGameWon(level, replay) || replay.moves !== moves.length)
        throw new Error('Game solution failed replay.');
      return finish('solved', moves);
    }
    for (const input of gameInputs) {
      const next = step(entry.state, input);
      if (next !== entry.state && !offer(next, entry, input)) return finish('limit');
    }
  }
  return finish('unreachable');
}

// Keys persist, so exploring again after collecting a key can only add reachable tiles.
export function inaccessible(level: GameLevel) {
  const reached = new Set([level.start]);
  const keys = new Set<string>();
  const blocked = new Set(level.walls);
  const entities = new Map(level.entities.map((item) => [item.cell, item]));
  let count = 0;
  while (count !== reached.size) {
    count = reached.size;
    for (const cell of reached) {
      for (const input of gameInputs) {
        const to = neighbor(level, cell, input);
        if (to === undefined || blocked.has(to) || reached.has(to)) continue;
        const entity = entities.get(to);
        if (entity?.kind === 'hazard' || (entity?.kind === 'door' && !keys.has(entity.key!)))
          continue;
        if (entity?.kind === 'key') keys.add(entity.id);
        reached.add(to);
      }
    }
  }
  const unreachableAssets = new Set<string>();
  for (const item of level.entities)
    if (item.asset && item.kind !== 'hazard' && !reached.has(item.cell))
      unreachableAssets.add(item.asset);
  return {
    unreachableLights: level.lights.filter((cell) => !reached.has(cell)),
    unreachableGoal: !reached.has(level.goal),
    unreachableAssets: [...unreachableAssets].sort(),
  };
}
