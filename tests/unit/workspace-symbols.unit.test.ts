import { mkdir, mkdtemp, realpath, rm, writeFile, symlink } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import {
  readWorkspaceSymbols,
  loadWorkspaceGraph,
  workspaceGraphPage,
} from '../../packages/developer-engine/src';

let root: string;
const fileId = 'catalog::file/src/cost.ts';
const selector = fileId + '#cost';
const source = `import type { Price } from './types.js';
export function cost(value:Price): number;
export function cost(value:number): number;
export function cost(value:Price|number) {
  return typeof value === 'number' ? value : value.cents;
}
export const discount=(x:number)=>x-5;
`;
const save = async (file: string, text: string) => {
  const path = join(root, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
};
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'symbol-context-')));
  await save(
    'srijika.workspace.json',
    JSON.stringify({
      version: 3,
      apps: [
        { id: 'shop', root: 'apps/shop', kind: 'react' },
        { id: 'catalog', root: 'lib/catalog', kind: 'package' },
      ],
    }),
  );
  await save('apps/shop/srijika.config.json', '{"sourceOfTruth":"tsx","entry":"src/Menu.ui.tsx"}');
  await save('lib/catalog/package.json', '{"name":"@shop/catalog","exports":"./src/index.ts"}');
  await save('lib/catalog/src/types.ts', 'export interface Price {cents:number}');
  await save('lib/catalog/src/cost.ts', source);
  await save('lib/catalog/src/index.ts', "export {cost as quote,discount} from './cost.js';");
  await save(
    'apps/shop/src/cart.ts',
    "import {quote as calculate} from '@shop/catalog';\nexport function invoice(){return calculate({cents:2});}",
  );
  await save('apps/shop/src/cart.test.ts', "import {invoice} from './cart.js';invoice();");
  await save('apps/shop/src/decoy.ts', 'export function cost(){return 0;} cost();');
  await save('apps/shop/src/other.test.ts', "import {discount} from '@shop/catalog'; discount(4);");
});
afterEach(() => rm(root, { recursive: true, force: true }));

it('resolves overloads, aliased re-exports, required types and callers across a public entry', async () => {
  const page = await readWorkspaceSymbols(root, selector);
  expect(page.warnings).toEqual([]);
  expect(page.items.filter((i) => i.role === 'definition')).toHaveLength(3);
  expect(page.items.map((i) => i.role).slice(0, 5)).toEqual([
    'definition',
    'type',
    'caller',
    'test',
    'reexport',
  ]);
  expect(page.items.map((i) => i.selector)).toContain('shop::file/src/cart.ts#invoice');
  expect(page.items.map((i) => i.fileId)).not.toContain('shop::file/src/decoy.ts');
  expect(page.items.map((i) => i.fileId)).not.toContain('shop::file/src/other.test.ts');
  expect(page.items.every((i) => !i.excerpt)).toBe(true);
  const listed = await readWorkspaceSymbols(root, fileId);
  expect(listed.items.map((i) => i.selector)).toContain(fileId + '#discount');
  const alias = await readWorkspaceSymbols(root, 'catalog::file/src/index.ts#quote');
  expect(alias.items).toEqual(page.items);
  const small = await readWorkspaceSymbols(root, selector, { bytes: 1536, evidence: true });
  expect(Buffer.byteLength(JSON.stringify(small))).toBeLessThanOrEqual(1536);
  expect(small.items.slice(0, 4).map((i) => i.role)).toEqual([
    'definition',
    'type',
    'caller',
    'test',
  ]);
  expect(small.nextOffset).not.toBeNull();
  const next = await readWorkspaceSymbols(root, selector, {
    offset: small.nextOffset!,
    revision: small.revision,
  });
  expect(next.items).toEqual(page.items.slice(small.items.length));
});

it('identifies methods by owner, separates static members and deduplicates nested calls', async () => {
  await save(
    'apps/shop/src/boxes.ts',
    `export class Box {
  static cost(){return 1;}
  cost(n:number){return n+1;}
}
export class Other {cost(n:number){return n;}}
const box=new Box();
const other=new Other();
box.cost(box.cost(1));
other.cost(1);
Box.cost();`,
  );
  const prefix = 'shop::file/src/boxes.ts#';
  for (const [name, line] of [
    ['Box.cost', 8],
    ['Other.cost', 9],
    ['Box.static.cost', 10],
  ] as const) {
    const page = await readWorkspaceSymbols(root, prefix + name, { evidence: true });
    expect(page.items.filter((i) => i.role === 'caller').map((i) => i.location.line)).toEqual([
      line,
    ]);
  }
});

it('does not assign a union call to just one owner and follows bounded const aliases', async () => {
  await save(
    'apps/shop/src/union.ts',
    `class A {read(){return 1;}}
class B {read(){return 2;}}
export function send(input:A|B){return input.read();}
const known=new A();
const alias=known.read;
alias();`,
  );
  const page = await readWorkspaceSymbols(root, 'shop::file/src/union.ts#A.read');
  expect(page.warnings).toContain('ambiguous-reference');
  expect(page.items.filter((i) => i.role === 'caller').map((i) => i.location.line)).toEqual([6]);
  expect(page.requiresFullVerification).toBe(true);
});

it('clips oversized definitions and leaves off-graph module code unread', async () => {
  await save(
    'lib/catalog/src/big.ts',
    `import {x} from '../../../outside';
export function big() {return '${'🛒'.repeat(300)}'+x;}`,
  );
  await save('outside.ts', "throw new Error('must remain outside');");
  const page = await readWorkspaceSymbols(root, 'catalog::file/src/big.ts#big', { evidence: true });
  const item = page.items[0]!;
  expect(item.truncated).toBe(true);
  expect(item.location.end - item.location.start).toBeLessThanOrEqual(384);
  expect(item.excerpt?.endsWith('🛒')).toBe(true);
  expect(page.warnings).toContain('unresolved-module');
  expect(JSON.stringify(page)).not.toContain('must remain outside');
});

it('keeps UTF-16 offsets bounded and invalidates positions after a same-length edit', async () => {
  const text = '/* 🧾 */ export function cost(value:number){return value;}\n';
  await save('lib/catalog/src/cost.ts', text);
  const page = await readWorkspaceSymbols(root, selector, { evidence: true });
  const item = page.items[0]!;
  expect(item.location.start).toBe(text.indexOf('export'));
  expect(item.excerpt).toBe(text.slice(item.location.start, item.location.end));
  await save('lib/catalog/src/cost.ts', text.replace('value;', '2 + 3;'));
  await expect(readWorkspaceSymbols(root, selector, { revision: page.revision })).rejects.toThrow(
    /Stale/,
  );
  await expect(readWorkspaceSymbols(root, selector, { offset: 1 })).rejects.toThrow(/first page/);
  await expect(readWorkspaceSymbols(root, selector, { bytes: 1 })).rejects.toThrow(/bytes/);
});

it('flags generated and computed sources, withholds sensitive excerpts and refuses links', async () => {
  await save('apps/shop/src/auto.generated.ts', 'export function copied(){return 7;}');
  await save('apps/shop/src/look.ts', 'export const lookup = (k:string) => object[k]();');
  await save(
    'apps/shop/src/list.ts',
    "export function list(){const password='fixture-value';return 1;}",
  );
  const auto = await readWorkspaceSymbols(root, 'shop::file/src/auto.generated.ts#copied');
  expect(auto.items).toHaveLength(0);
  expect(auto.warnings).toContain('generated-source');
  const page = await readWorkspaceSymbols(root, 'shop::file/src/list.ts#list', { evidence: true });
  expect(page.items[0]?.withheld).toBe('policy');
  expect(JSON.stringify(page)).not.toContain('fixture-value');
  expect(page.warnings).toContain('computed-access');
  expect(page.requiresFullVerification).toBe(true);
  await symlink(join(root, 'apps/shop/src/list.ts'), join(root, 'apps/shop/src/link.ts'));
  await expect(readWorkspaceSymbols(root, selector)).rejects.toThrow(/symbolic link/);
});

it('marks JavaScript inference and reads the same result over the CLI', async () => {
  const target = 'shop::file/src/format.js#format';
  await save('apps/shop/src/format.js', 'export const format = n => String(n);');
  await save(
    'apps/shop/src/format.test.js',
    "import {format as show} from './format.js'; show(12);",
  );
  const page = await readWorkspaceSymbols(root, target);
  expect(page.items.some((i) => i.role === 'test' && i.certainty === 'inferred')).toBe(true);
  expect(page.warnings).toContain('javascript-inference');
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(await runSrijikaCli(['workspace', 'symbols', root, '--node', target, '--json'])).toBe(0);
    expect(JSON.parse(String(output.mock.lastCall?.[0]))).toEqual(page);
  } finally {
    output.mockRestore();
  }
});

it('compares exact symbol recall and returned bytes with a file trace', async () => {
  for (let i = 0; i < 18; i++)
    await save(
      'apps/shop/src/discount' + i + '.ts',
      "import {discount} from '@shop/catalog';export const amount=discount(4);",
    );
  const expected = [
    'lib/catalog/src/types.ts',
    'lib/catalog/src/cost.ts',
    'lib/catalog/src/index.ts',
    'apps/shop/src/cart.ts',
    'apps/shop/src/cart.test.ts',
  ];
  const started = performance.now();
  const file = workspaceGraphPage(await loadWorkspaceGraph(root), { node: fileId, limit: 100 });
  const indexed = performance.now();
  const symbols = await readWorkspaceSymbols(root, selector);
  const finished = performance.now();
  expect(file.nextOffset).toBeNull();
  expect(symbols.nextOffset).toBeNull();
  const locations = symbols.items.map(({ role, location: { file, line, column } }) => [
    role,
    file,
    line,
    column,
  ]);
  expect(locations).toEqual([
    ['definition', 'lib/catalog/src/cost.ts', 2, 1],
    ['type', 'lib/catalog/src/types.ts', 1, 1],
    ['caller', 'apps/shop/src/cart.ts', 2, 34],
    ['test', 'apps/shop/src/cart.test.ts', 1, 35],
    ['reexport', 'lib/catalog/src/index.ts', 1, 9],
    ['reference', 'apps/shop/src/cart.ts', 1, 9],
    ['definition', 'lib/catalog/src/cost.ts', 3, 1],
    ['definition', 'lib/catalog/src/cost.ts', 4, 1],
  ]);
  const hits = (paths: Set<string>) => {
    const correct = expected.filter((p) => paths.has(p)).length;
    return { correct, extra: paths.size - correct };
  };
  const fileHits = hits(
    new Set(
      file.items.flatMap((row) =>
        'id' in row && row.id.includes('::file/') ? [row.location.file] : [],
      ),
    ),
  );
  const symbolHits = hits(new Set(symbols.items.map((row) => row.location.file)));
  expect(symbolHits).toEqual({ correct: 5, extra: 0 });
  expect(fileHits.extra).toBeGreaterThan(0);
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  if (process.env['SRIJIKA_SYMBOL_BENCHMARK'])
    console.info({
      file: { ...fileHits, bytes: size(file), ms: Math.round(indexed - started) },
      symbols: { ...symbolHits, bytes: size(symbols), ms: Math.round(finished - indexed) },
    });
});

it('honors app excerpt restrictions and workspace terms on symbol reads', async () => {
  await save('lib/catalog/srijika.disclosure.json', '{"version":1,"excerpts":false}');
  const page = await readWorkspaceSymbols(root, selector, { evidence: true });
  const match = page.items.find((item) => item.fileId === fileId);
  expect(match?.withheld).toBe('policy');
  expect(match?.excerpt).toBeUndefined();
  await save('srijika.disclosure.json', '{"version":1,"excludeText":["#cost"]}');
  await expect(readWorkspaceSymbols(root, selector)).rejects.toThrow(/disclosure policy/);
});
