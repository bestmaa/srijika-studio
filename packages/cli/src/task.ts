import {
  discloseGraph,
  disclosurePolicy,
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
import { categoryOf, gitHead } from './decision-history.js';
import {
  listDecisions,
  saveDecision,
  forgetDecision,
  decisionHistory,
  reviewDecision,
} from './project-memory.js';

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
  const reviewing = action === 'compact' || action === 'rollback' || action === 'export';
  assertKnownOptions(parsed, [
    ...shared,
    ...(action === 'save' ? ['note', 'kind', 'test', 'supersedes'] : reviewing ? ['approve'] : []),
  ]);
  if (
    extra.length ||
    !(
      action === 'list' ||
      (action === 'history' && !value) ||
      (value && (action === 'save' || action === 'forget' || reviewing))
    )
  )
    throw new Error('Use memory save, list, history, compact, rollback, export or forget.');
  const root = await rootFor(parsed);
  if (action === 'forget' && value) {
    await forgetDecision(root, value);
    console.log(JSON.stringify({ forgotten: value }));
    return 0;
  }
  const target = stringOption(parsed, 'target');
  if (target !== undefined) backendTarget(target);
  const policy = await disclosurePolicy(root);
  const snapshot = await taskGraph(root, parsed).catch((error: unknown) => {
    if (action === 'save') throw error;
  });
  const graph = snapshot ? discloseGraph(snapshot.graph, policy).graph : undefined;
  if (reviewing && value) {
    console.log(
      JSON.stringify(
        await reviewDecision(root, action, value, graph?.revision, stringOption(parsed, 'approve')),
      ),
    );
  } else if (action === 'history') {
    console.log(JSON.stringify(await decisionHistory(root, graph?.revision)));
  } else if (action === 'save' && value && graph) {
    if (!policy.allowsText(value)) throw new Error('Decision withheld.');
    const {
      id: selector,
      location: { file, line, column },
    } = taskMatches(graph, value).target;
    const note = stringOption(parsed, 'note')?.trim();
    if (!note) throw new Error('Provide a public-safe decision using --note.');
    const category = categoryOf(stringOption(parsed, 'kind') ?? 'decision');
    const test = stringOption(parsed, 'test');
    if (
      test !== undefined &&
      !graph.nodes.some((n) => n.kind === 'test' && n.location.file === test)
    )
      throw new Error('Choose an indexed test file for --test.');
    const gitRevision = await gitHead(root);
    const id = await saveDecision(
      root,
      {
        selector,
        revision: graph.revision,
        note,
        category,
        source: { file, line, column },
        ...(test && { test }),
        ...(gitRevision && { gitRevision }),
      },
      stringOption(parsed, 'supersedes'),
    );
    console.log(JSON.stringify({ id, selector }));
  } else {
    const rows = await listDecisions(root);
    if (value && !policy.allowsText(value)) throw new Error('Decision withheld.');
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
          stale: graph
            ? revision !== graph.revision || (row.stale === undefined ? false : row.stale)
            : null,
        })),
      ),
    );
  }
  return 0;
}
