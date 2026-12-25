import { SrijikaProjectFileSystem } from '@srijika/developer-engine';
import { stringOption, type ParsedArguments } from './arguments.js';
import { runContext } from './context.js';

const maxPage = 98304;
async function readPage(name: string) {
  if (name !== '-') {
    const fs = await SrijikaProjectFileSystem.open(process.cwd());
    if ((await fs.inspectRegularFile(name)).nlink !== 1) throw new Error('Use an unlinked page.');
    return (await fs.readText(name, maxPage + 2)).source;
  }
  if (process.stdin.isTTY) throw new Error('Pipe a Compact V2 page into standard input.');
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    if (!Buffer.isBuffer(chunk) || (length += chunk.length) > maxPage + 2)
      throw new Error('Page too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function reference(row: unknown, item: boolean) {
  if (!Array.isArray(row) || (item ? ![8, 9].includes(row.length) : row.length !== 5)) return;
  const [id, kind, file, line, column, relation, distance, inferred] = row as unknown[];
  if (
    (id !== null && (typeof id !== 'string' || !id)) ||
    typeof kind !== 'string' ||
    typeof file !== 'string' ||
    !file ||
    !Number.isSafeInteger(line) ||
    !Number.isSafeInteger(column)
  )
    return;
  if (
    item &&
    (!(relation === 'caller' || relation === 'uses' || relation === 'reuse') ||
      !Number.isSafeInteger(distance) ||
      (inferred !== 0 && inferred !== 1))
  )
    return;
  return id ?? 'file/' + file;
}

// A saved page supplies identifiers only. The engine resolves and authorizes
// every relationship against the current graph before returning any detail.
async function selection(name: string, item: string) {
  try {
    const value: unknown = JSON.parse(await readPage(name));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    const { version, compact, revision, items, target, depth } = value as Record<string, unknown>;
    const origin = reference(target, false);
    if (
      version !== 2 ||
      compact !== true ||
      typeof revision !== 'string' ||
      !/^[a-f0-9]{64}$/.test(revision) ||
      !origin ||
      !Array.isArray(items) ||
      items.length > 100 ||
      typeof depth !== 'number' ||
      !Number.isInteger(depth) ||
      depth < 1 ||
      depth > 16
    )
      throw new Error();
    const ids = items.map((row: unknown) => reference(row, true));
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length || !ids.includes(item))
      throw new Error();
    return { origin, revision, depth };
  } catch {
    throw new Error('Choose a valid Compact V2 page containing the requested item.');
  }
}

export async function runExpand(parsed: ParsedArguments) {
  const get = (name: string) => stringOption(parsed, name);
  const item = parsed.positionals[0],
    layer = get('layer'),
    page = get('page');
  if (
    !item ||
    parsed.positionals.length !== 1 ||
    !layer ||
    !['2', '3', '4'].includes(layer) ||
    parsed.options.has('expand') ||
    parsed.options.has('graph')
  )
    throw new Error('Use expand <item-id> --layer 2|3|4 with --page or --from and --revision.');
  let origin = get('from');
  const options = new Map(parsed.options);
  if (page !== undefined) {
    if (origin !== undefined || get('revision') !== undefined || get('depth') !== undefined)
      throw new Error('The saved page supplies the origin, revision and depth.');
    const selected = await selection(page, item);
    options.delete('page');
    origin = selected.origin;
    options.set('revision', selected.revision);
    options.set('depth', String(selected.depth));
  }
  if (!origin || !options.has('revision'))
    throw new Error('Supply --from and --revision or --page <file|->.');
  options.delete('from');
  options.set('expand', item);
  return runContext({ positionals: [origin], options });
}
