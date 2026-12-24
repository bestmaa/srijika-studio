import {
  backendTarget,
  inspectGraph,
  SrijikaProjectFileSystem,
  loadProjectImpact,
  resolveContextRoot,
  readTaskProfile,
  taskMatches,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { listDecisions, saveDecision, forgetDecision } from './project-memory.js';

const shared = ['project', 'app', 'json', 'target'];

async function taskGraph(root: string, parsed: ParsedArguments) {
  const value = stringOption(parsed, 'target');
  const fs = await SrijikaProjectFileSystem.open(root);
  if (
    (await fs.isRegularFile('srijika.config.json')) ||
    (await fs.isRegularFile('srijika.browser.json'))
  ) {
    if (value !== undefined) throw new Error('Select a backend project to use a target.');
    return loadProjectImpact(root);
  }
  return inspectGraph(root, value === undefined ? undefined : backendTarget(value));
}

function rootFor(parsed: ParsedArguments) {
  booleanOption(parsed, 'json');
  return resolveContextRoot(
    stringOption(parsed, 'project') ?? process.cwd(),
    stringOption(parsed, 'app'),
  );
}

export async function runTask(parsed: ParsedArguments) {
  assertKnownOptions(parsed, [
    ...shared,
    'profile',
    'tokens',
    'limit',
    'offset',
    'revision',
    'evidence',
    'memory',
    'session',
    'ack',
    'cache',
  ]);
  const [selector, ...more] = parsed.positionals;
  if (!selector || more.length) throw new Error('Choose one task selector.');
  const profile = stringOption(parsed, 'profile');
  if (profile !== undefined && profile !== 'auto') throw new Error('Use --profile auto.');
  const tokens = stringOption(parsed, 'tokens');
  const limit = stringOption(parsed, 'limit');
  const revision = stringOption(parsed, 'revision');
  const root = await rootFor(parsed);
  const session = stringOption(parsed, 'session');
  const cache = stringOption(parsed, 'cache');
  if (cache !== undefined && (!session || !['disk', 'memory', 'off', 'clear'].includes(cache)))
    throw new Error('Use --cache memory, disk, off or clear with --session.');
  const snapshot = await taskGraph(root, parsed);
  const result = await readTaskProfile(
    root,
    snapshot.graph,
    selector,
    {
      filtered: 'filtered' in snapshot && snapshot.filtered,
      ...(profile !== undefined && { profile }),
      ...(tokens !== undefined && { tokens: Number(tokens) }),
      ...(limit !== undefined && { limit: Number(limit) }),
      offset: Number(stringOption(parsed, 'offset') ?? 0),
      evidence: booleanOption(parsed, 'evidence'),
      ...(revision !== undefined && { revision }),
      ...(booleanOption(parsed, 'memory') && { decisions: await listDecisions(root) }),
    },
    {
      session,
      ack: stringOption(parsed, 'ack'),
      cache: (cache ?? 'disk') as 'disk' | 'memory' | 'off' | 'clear',
      scope: [
        'cli',
        stringOption(parsed, 'app'),
        stringOption(parsed, 'target'),
        ...('backend' in snapshot ? [snapshot.backend.target, snapshot.backend.mode] : []),
      ],
    },
  );
  console.log(JSON.stringify(result));
  return 0;
}

export async function runMemory(parsed: ParsedArguments) {
  const [action, value, ...extra] = parsed.positionals;
  assertKnownOptions(parsed, action === 'save' ? [...shared, 'note'] : shared);
  if (extra.length || !(action === 'list' || (value && (action === 'save' || action === 'forget'))))
    throw new Error('Use memory save <selector> --note <text>, list [selector] or forget <id>.');
  const root = await rootFor(parsed);
  if (action === 'forget' && value) {
    await forgetDecision(root, value);
    console.log(JSON.stringify({ forgotten: value }));
    return 0;
  }
  if (action === 'save' && value) {
    const { graph } = await taskGraph(root, parsed);
    const selector = taskMatches(graph, value).target.id;
    const note = stringOption(parsed, 'note')?.trim();
    if (!note) throw new Error('Provide a public-safe decision using --note.');
    const id = await saveDecision(root, { selector, revision: graph.revision, note });
    console.log(JSON.stringify({ id, selector }));
  } else {
    const target = stringOption(parsed, 'target');
    if (target !== undefined) backendTarget(target);
    const rows = await listDecisions(root);
    const snapshot = await taskGraph(root, parsed).catch(() => undefined);
    const graph = snapshot?.graph;
    let selector = value;
    if (value && !rows.some((row) => row.selector === value)) {
      if (!graph)
        throw new Error(
          'Cannot resolve the selector. Use an exact saved selector from memory list.',
        );
      selector = taskMatches(graph, value).target.id;
    }
    const decisions = rows.filter((row) => !selector || row.selector === selector);
    console.log(
      JSON.stringify(
        decisions.map(({ revision, ...row }) => ({
          ...row,
          stale: graph ? revision !== graph.revision : null,
        })),
      ),
    );
  }
  return 0;
}
