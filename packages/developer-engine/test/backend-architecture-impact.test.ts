import { appendFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  architectureImpact,
  BackendImpactIndex,
  traceImpact,
  SrijikaProjectFileSystem,
} from '../src/index.js';

async function workspace(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'source-impact-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await Promise.all(
    Object.entries(files).map(async ([file, source]) => {
      const absolute = join(root, file);
      await mkdir(dirname(absolute), { recursive: true });
      await writeFile(absolute, source);
    }),
  );
  return root;
}

const suites = [
  {
    target: 'typescript',
    price: 'src/price.ts',
    test: 'price.test.ts',
    at: { file: 'src/price.test.ts', line: 1, column: 1 },
    files: {
      'src/price.ts': 'export const price = 9;\n',
      'src/price.test.ts': '// verify\r\nimport { price } from "./price.js";\r\nprice();\r\n',
      'src/unrelated.ts': 'export const other = 1;\n',
    },
  },
  {
    target: 'go',
    price: 'src/price/price.go',
    test: 'TestPrice',
    at: { file: 'src/price/price_test.go', line: 3, column: 6 },
    files: {
      'go.mod': 'module shop.test/sample\n',
      'src/price/price.go': 'package price\nconst Value = 9\n',
      'src/price/price_test.go':
        'package price\nimport "testing"\nfunc TestPrice(t *testing.T) { _ = Value }\n',
      'src/unrelated/stock.go': 'package unrelated\nconst Count = 1\n',
    },
  },
  {
    target: 'rust',
    price: 'src/price.rs',
    test: 'check_price',
    at: { file: 'src/price.rs', line: 3, column: 4 },
    files: {
      'Cargo.toml': '[package]\nname="shop"\nversion="0.1.0"\nedition="2024"\n',
      'src/lib.rs': 'mod price;\nmod unrelated;\n',
      'src/price.rs':
        'pub const VALUE: i32 = 9;\n#[test]\nfn check_price() { assert_eq!(VALUE, 9); }\n',
      'src/unrelated.rs': 'pub const COUNT: i32 = 1;\n',
    },
  },
] as const;

it.each(suites)(
  'traces only the affected tests in a standalone $target package',
  async ({ target, files, price, test, at }) => {
    const root = await workspace({
      ...files,
      '.env': 'DATABASE_URL=local-value\n',
      '.srijika/generated/ignored.ts': 'throw new Error("should not execute");\n',
      'private.txt': 'private-content',
    });
    await appendFile(join(root, price), '// private-content\n');
    const index = new BackendImpactIndex();
    const { graph } = await architectureImpact(root, target, index);
    expect(await architectureImpact(root, target)).toEqual({ root, graph });
    expect(JSON.stringify(graph)).not.toMatch(
      /local-value|private-content|\.env|ignored\.ts|private\.txt/,
    );
    expect(JSON.stringify(graph)).not.toContain(root);
    const id = 'file/' + price;
    const trace = traceImpact(graph, id, 'downstream');
    expect(JSON.stringify(trace)).not.toContain('unrelated');
    const reached = trace.items.find(({ node }) => node.label === test)!;
    expect(reached.node.kind).toBe('test');
    expect(reached.node.location).toMatchObject(at);
    expect(reached.path.length).toBeGreaterThan(0);
    for (const { location, reason } of reached.path) {
      expect(reason).not.toBe('');
      expect(Object.keys(files)).toContain(location.file);
      expect(location.line).toBeGreaterThan(0);
      expect(location.column).toBeGreaterThan(0);
    }
    await writeFile(join(root, '.env'), 'DATABASE_URL=another-local-value\n');
    expect((await architectureImpact(root, target, index)).graph).toEqual(graph);
    await appendFile(join(root, price), '// changed without moving imports\n');
    const updated = await architectureImpact(root, target, index);
    expect(updated).toEqual(await architectureImpact(root, target));
    expect(updated.graph.nodes.map((n) => n.id)).toEqual(graph.nodes.map((n) => n.id));
    expect(() =>
      traceImpact(updated.graph, id, 'downstream', { revision: graph.revision }),
    ).toThrow(/Stale graph revision/);
  },
);

it('hashes the same TypeScript source it analyzes and redacts unresolved specifiers', async () => {
  const root = await workspace({
    'src/price.ts': 'export type Price = number;\n',
    'src/entry.ts':
      '// 🥭\r\nimport type { Price } from "./price";\r\nimport "./internal-private-value";\r\n',
  });
  const reads = vi.spyOn(SrijikaProjectFileSystem.prototype, 'readText');
  try {
    const { graph } = await architectureImpact(root, 'typescript');
    expect(reads.mock.calls.filter(([file]) => file === 'src/entry.ts')).toHaveLength(1);
    expect(JSON.stringify(graph)).not.toContain('internal-private-value');
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        reason: 'Imports type',
        from: 'file/src/entry.ts',
        to: 'file/src/price.ts',
      }),
    );
    expect(graph.edges.find((e) => e.reason === 'Imports type')?.location).toMatchObject({
      file: 'src/entry.ts',
      line: 2,
      column: 28,
    });
    expect(graph.nodes.find((n) => n.kind === 'uncertain')?.location).toMatchObject({
      file: 'src/entry.ts',
      line: 3,
      column: 8,
    });
  } finally {
    reads.mockRestore();
  }
});

it.skipIf(process.platform === 'win32')(
  'rejects links to sources outside the selected package',
  async () => {
    const [root, outside] = await Promise.all([
      workspace({ 'src/price.ts': 'export {}' }),
      workspace({ 'private.ts': 'private-content' }),
    ]);
    await symlink(join(outside, 'private.ts'), join(root, 'src/escape.ts'));
    await expect(architectureImpact(root, 'typescript')).rejects.toThrow(/symbolic link|symlink/i);
  },
);
