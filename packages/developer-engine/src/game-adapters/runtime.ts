import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { checkedJson } from '../extension-validation.js';
import {
  gameInputs,
  initialGameState,
  isGameWon,
  stepGame,
  type GameInput,
  type GameState,
} from '../game-rules/index.js';
import { validateGameProfile, type GameGenre, type GameProfile } from './profiles.js';

export const gameCapabilities = {
  puzzle: { view: 'grid', controls: gameInputs },
  platformer: { view: 'platforms', controls: ['ArrowLeft', 'ArrowRight'] },
  racing: { view: 'track', controls: ['ArrowLeft', 'ArrowRight', 'ArrowUp'] },
  strategy: { view: 'turns', controls: ['Space', 'Enter'] },
  '3d': { view: 'world', controls: [...gameInputs, 'PageUp', 'PageDown'] },
} as const;

export type GameFrame =
  | { genre: 'puzzle'; state: GameState; won: boolean }
  | { genre: 'platformer'; platform: number; height: number; won: boolean }
  | { genre: 'racing'; lane: number; checkpoint: number; completedLaps: number; won: boolean }
  | { genre: 'strategy'; active: string; actionsLeft: number; round: number }
  | { genre: '3d'; position: [number, number, number]; won: boolean };

export interface GameRenderer {
  views: readonly (typeof gameCapabilities)[GameGenre]['view'][];
  draw(frame: GameFrame, profile: GameProfile): void;
}

export function gameTextRenderer(output: { textContent: string | null }): GameRenderer {
  return {
    views: ['grid', 'platforms', 'track', 'turns', 'world'],
    draw(frame, profile) {
      output.textContent = profile.id + ' · ' + JSON.stringify(frame);
    },
  };
}

function simulation(profile: GameProfile): (key?: string) => GameFrame {
  switch (profile.genre) {
    case 'puzzle': {
      let state = initialGameState(profile.level);
      return (key) => {
        if (key) state = stepGame(profile.level, state, key as GameInput);
        return { genre: profile.genre, state, won: isGameWon(profile.level, state) };
      };
    }
    case 'platformer': {
      let platform = 0;
      const { heights, jump } = profile;
      return (key) => {
        if (key && platform < heights.length - 1) {
          const next = platform + (key === 'ArrowLeft' ? -1 : 1);
          if (next >= 0 && heights[next]! - heights[platform]! <= jump) platform = next;
        }
        return {
          genre: profile.genre,
          platform,
          height: heights[platform]!,
          won: platform === heights.length - 1,
        };
      };
    }
    case 'racing': {
      let lane = profile.startLane,
        checkpoint = 0,
        completedLaps = 0;
      return (key) => {
        if (completedLaps < profile.laps) {
          if (key === 'ArrowLeft' && lane > 0) lane--;
          if (key === 'ArrowRight' && lane < profile.lanes - 1) lane++;
          if (
            key === 'ArrowUp' &&
            lane === profile.checkpoints[checkpoint] &&
            ++checkpoint === profile.checkpoints.length
          ) {
            checkpoint = 0;
            completedLaps++;
          }
        }
        return {
          genre: profile.genre,
          lane,
          checkpoint,
          completedLaps,
          won: completedLaps === profile.laps,
        };
      };
    }
    case 'strategy': {
      let turn = 0,
        actionsLeft = profile.actions;
      return (key) => {
        if (key === 'Space' && actionsLeft) actionsLeft--;
        if (key === 'Enter') {
          turn++;
          actionsLeft = profile.actions;
        }
        return {
          genre: profile.genre,
          active: profile.turns[turn % profile.turns.length]!,
          actionsLeft,
          round: 1 + Math.floor(turn / profile.turns.length),
        };
      };
    }
    case '3d': {
      const position = [...profile.start] as [number, number, number];
      const won = () => position.every((n, i) => n === profile.goal[i]);
      return (key) => {
        if (key && !won()) {
          const axis =
            key === 'ArrowLeft' || key === 'ArrowRight' ? 0 : key.startsWith('Page') ? 2 : 1;
          const next =
            position[axis] + (['ArrowRight', 'ArrowUp', 'PageUp'].includes(key) ? 1 : -1);
          if (next >= 0 && next < profile.bounds[axis]) position[axis] = next;
        }
        return { genre: profile.genre, position, won: won() };
      };
    }
  }
}

const saveSchema = Type.Object(
  {
    version: Type.Literal(1),
    genre: Type.String(),
    id: Type.String(),
    revision: Type.Integer(),
    inputs: Type.Array(Type.String(), { maxItems: 4096 }),
  },
  { additionalProperties: false },
);
export type GameSave = Static<typeof saveSchema>;

function restore(profile: GameProfile, saved: unknown, allowed: readonly string[]) {
  if (saved === undefined) return [];
  const value = checkedJson(saved, 65536);
  if (
    !Value.Check(saveSchema, value) ||
    value.id !== profile.id ||
    value.genre !== profile.genre ||
    value.revision !== profile.revision ||
    value.inputs.some((key) => !allowed.includes(key))
  )
    throw new Error('Incompatible game save. Check the profile, revision and controls.');
  return value.inputs;
}

export function createGameSample(input: unknown, renderer: GameRenderer, saved?: unknown) {
  const profile = validateGameProfile(input);
  const { view, controls } = gameCapabilities[profile.genre];
  const allowed: readonly string[] = controls;
  const advance = simulation(profile);
  const history = restore(profile, saved, allowed);
  for (const key of history) advance(key);

  function draw(next: GameRenderer) {
    if (!next.views.includes(view)) throw new Error('Renderer requires the ' + view + ' view.');
    next.draw(structuredClone(advance()), structuredClone(profile));
  }
  draw(renderer);
  return {
    frame: () => structuredClone(advance()),
    step(key: string) {
      if (!allowed.includes(key)) throw new Error('Unsupported control for ' + profile.genre + '.');
      if (history.length >= 4096) throw new Error('Replay limit reached. Start a new sample.');
      history.push(key);
      advance(key);
      draw(renderer);
    },
    swap(next: GameRenderer) {
      draw(next);
      renderer = next;
    },
    save(): GameSave {
      const { id, genre, revision } = profile;
      return { version: 1, id, genre, revision, inputs: [...history] };
    },
  };
}
