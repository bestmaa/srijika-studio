import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { windowsDeviceName } from '../backend/generation-model.js';
import { checkedJson } from '../extension-validation.js';
import { SRIJIKA_IGNORED_PROJECT_DIRECTORIES } from '../project-filesystem.js';

const closed = { additionalProperties: false };
const limit = 64 * 1024;
const key = Type.String({ pattern: '^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$', maxLength: 48 });
const requirement = Type.Object(
  {
    id: key,
    capability: key,
    depends: Type.Optional(Type.Array(key, { maxItems: 62 })),
  },
  closed,
);
export const productWorkSchema = Type.Object(
  {
    version: Type.Literal(1),
    project: Type.Union([Type.Literal('new'), Type.Literal('existing')]),
    mode: Type.Optional(
      Type.Union([Type.Literal('economy'), Type.Literal('balanced'), Type.Literal('deep')]),
    ),
    blueprint: Type.Optional(
      Type.Union([
        Type.Literal('restaurant'),
        Type.Literal('commerce'),
        Type.Literal('crm'),
        Type.Literal('saas'),
        Type.Literal('game'),
        Type.Literal('custom'),
      ]),
    ),
    changed: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 512 }), { maxItems: 64 }),
    ),
    requirements: Type.Optional(Type.Array(requirement, { maxItems: 62 })),
  },
  closed,
);

export type ProductWorkInput = Static<typeof productWorkSchema>;
export type ProductWorkRequirement = Required<Static<typeof requirement>>;
export type ProductWorkGoal = Pick<ProductWorkInput, 'version' | 'project' | 'blueprint'> & {
  mode: NonNullable<ProductWorkInput['mode']>;
  requirements: ProductWorkRequirement[];
  changed: string[];
};

function changedPaths(input: string[]) {
  const paths = [...new Set(input)].sort();
  const names = new Set<string>();
  for (const path of paths) {
    if (
      path.startsWith('-') ||
      path
        .split('/')
        .some(
          (part) =>
            !part ||
            part === '.' ||
            part === '..' ||
            /[\\:<>"|?*\p{Cc}\p{Cf}]|[ .]$/u.test(part) ||
            windowsDeviceName.test(part) ||
            SRIJIKA_IGNORED_PROJECT_DIRECTORIES.has(part.toLowerCase()),
        )
    )
      throw new Error('Use exact portable project-relative changed paths.');
    const name = path.normalize('NFC').toLowerCase();
    if (names.has(name)) throw new Error('Ambiguous changed path spelling.');
    names.add(name);
  }
  return paths;
}

function requirements(input: Static<typeof requirement>[]) {
  const entries = new Map<string, ProductWorkRequirement>();
  for (const { id, capability, depends = [] } of input) {
    const item = { id, capability, depends: [...new Set(depends)].sort() };
    const prior = entries.get(id);
    if (prior && JSON.stringify(item) !== JSON.stringify(prior))
      throw new Error('Ambiguous work requirement ID: ' + id + '.');
    entries.set(id, item);
  }
  const active = new Set<string>(),
    done = new Set<string>();
  function visit(id: string) {
    if (done.has(id)) return;
    if (active.has(id)) throw new Error('Work requirement cycle at ' + id + '.');
    const item = entries.get(id);
    if (!item) throw new Error('Missing work prerequisite: ' + id + '.');
    active.add(id);
    item.depends.forEach(visit);
    active.delete(id);
    done.add(id);
  }
  for (const id of entries.keys()) visit(id);
  return [...entries.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

export function normalizeGoal(input: unknown): ProductWorkGoal {
  let goal: unknown;
  try {
    goal = checkedJson(input, limit + 1);
  } catch {
    throw new Error('Use a plain JSON work goal up to 64 KiB.');
  }
  if (!Value.Check(productWorkSchema, goal))
    throw new Error(
      'Expected a version 1 work goal with a project kind, supported mode and at most 62 requirements.',
    );
  const { project, blueprint, mode = 'balanced' } = goal;
  if (project === 'new' ? !blueprint : blueprint !== undefined)
    throw new Error(
      'Choose exactly one blueprint for a new project and omit it for existing work.',
    );
  const changed = changedPaths(goal.changed ?? []);
  if (project === 'new' && changed.length)
    throw new Error('Only existing projects can specify changed paths.');
  const normalized: ProductWorkGoal = {
    version: 1,
    project,
    ...(blueprint && { blueprint }),
    mode,
    changed,
    requirements: requirements(goal.requirements ?? []),
  };
  if (Buffer.byteLength(JSON.stringify(normalized)) > limit)
    throw new Error('Normalized work goal exceeds 64 KiB.');
  return normalized;
}

export function parseProductWorkJson(text: string): ProductWorkGoal {
  if (typeof text !== 'string' || Buffer.byteLength(text) > limit)
    throw new Error('Expected a work goal up to 64 KiB.');
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error('Expected valid JSON for the work goal.');
  }
  const objects: Set<string>[] = [];
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/gu)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1)) as string;
      const keys = objects.at(-1)!;
      if (keys.has(key)) throw new Error('Duplicate work goal property.');
      keys.add(key);
    }
  }
  return normalizeGoal(input);
}
