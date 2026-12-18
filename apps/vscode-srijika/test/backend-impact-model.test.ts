import { appendFile, cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import {
  BackendImpactIndex,
  createConfiguredWorkspace,
  traceImpact,
  workspaceChoice,
  type BackendImpactGraph,
} from '@srijika/developer-engine';
import { affectedTests, operationOwner, pathSteps } from '../src/backend-impact-model';
import { impactSnapshot } from '../src/backend-impact-project';

async function temporary() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'impact-editor-')));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

it('opens the selected operation owner and affected tests in a mixed project', async () => {
  const root = await temporary();
  const fixture = new URL('../../../examples/native-gateways/', import.meta.url);
  await Promise.all(
    ['go.mod', 'Cargo.toml', 'srijika.bindings.json', 'src'].map((path) =>
      cp(new URL(path, fixture), join(root, path), { recursive: true }),
    ),
  );
  const path = 'src/features/orders/operations/quote/';
  await mkdir(join(root, 'tests'));
  await Promise.all([
    writeFile(join(root, 'tests/quote.test.ts'), 'import "../' + path + 'quote.ts";\n'),
    writeFile(
      join(root, path, 'quote_test.go'),
      'package quote\nimport "testing"\nfunc TestQuote(t *testing.T) { _ = Quote }\n',
    ),
    appendFile(join(root, path, 'quote.rs'), '\n#[test]\nfn checks_quote() { let _ = quote; }\n'),
  ]);
  for (const [target, file, label] of [
    ['typescript', 'quote.ts', 'quote.test.ts'],
    ['rust', 'quote.rs', 'checks_quote'],
    ['go', 'quote.go', 'TestQuote'],
  ] as const) {
    const { graph } = await impactSnapshot({ root, target });
    const operation = graph.nodes.find((n) => n.id === 'orders/operation/quote')!;
    const owner = operationOwner(graph, operation)!;
    expect(owner.location.file).toBe(path + file);
    const field = 'orders/field/shipping_cents';
    const tests = affectedTests(graph, field);
    expect(tests.map((n) => n.label)).toEqual([label]);
    const route = traceImpact(graph, field, 'downstream').items.find(
      (i) => i.node.id === tests[0]!.id,
    )!;
    const down = pathSteps(graph, route.path, 'downstream');
    expect(down[0]?.label).toContain('shipping_cents → quote');
    expect(down.at(-1)?.label).toContain('→ ' + label);
    const up = traceImpact(graph, operation.id, 'upstream').items.find(
      (i) => i.node.id === owner.id,
    )!;
    expect(pathSteps(graph, up.path, 'upstream').at(-1)).toMatchObject({
      description: 'Implemented by source',
      location: { file: 'srijika.bindings.json' },
    });
  }
});

it('uses the declaration for built-ins and discovers tests beyond the first page through cycles', async () => {
  const root = join(await temporary(), 'shop');
  await createConfiguredWorkspace(
    root,
    workspaceChoice({ target: 'typescript', mode: 'managed' }),
    {},
  );
  const { graph } = await impactSnapshot({
    root: join(root, 'apps/api'),
    workspaceRoot: root,
    target: 'typescript',
  });
  const operation = graph.nodes.find((n) => n.id === 'orders/operation/list')!;
  expect(operationOwner(graph, operation)?.location.file).toBe(
    'apps/api/src/features/orders/orders.resource.ts',
  );
  const location = operation.location;
  const linked: BackendImpactGraph = { ...graph, nodes: [...graph.nodes], edges: [...graph.edges] };
  let to = operation.id;
  for (let i = 0; i < 130; i++) {
    const id = 'test/consumer/' + i;
    linked.nodes.push({ id, label: id, kind: 'test', location });
    linked.edges.push({ from: id, to, location, reason: 'Tests operation' });
    to = id;
  }
  linked.edges.push({ from: operation.id, to, location, reason: 'Completes cycle' });
  expect(affectedTests(linked, operation.id)).toHaveLength(130);
});

const files = {
  python: {
    'src/price.py': 'def total() -> int:\n    return 1\n',
    'src/test_price.py': 'from price import total\n\ndef test_price():\n    assert total() == 1\n',
  },
  typescript: {
    'src/public.ts': 'export function price() { return 5 }\n',
    'src/public.test.ts': 'import {price} from "./public.js";\nprice();\n',
  },
  rust: {
    'Cargo.toml': '[package]\nname="shop"\nversion="0.1.0"\nedition="2024"\n',
    'src/lib.rs':
      'pub fn price() -> u32 { 5 }\n#[test]\nfn price_test(){ assert_eq!(price(), 5); }\n',
  },
  go: {
    'go.mod': 'module example.org/shop\n',
    'src/public.go': 'package shop\nfunc Price() int { return 5 }\n',
    'src/public_test.go':
      'package shop\nimport "testing"\nfunc TestPrice(t *testing.T){ _ = Price() }\n',
  },
};
it.each([
  ['typescript', 'src/public.ts', 'public.test.ts'],
  ['rust', 'src/lib.rs', 'price_test'],
  ['go', 'src/public.go', 'TestPrice'],
  ['python', 'src/price.py', 'test_price'],
] as const)(
  'traces saved %s source and test changes without a managed server',
  async (target, file, label) => {
    const root = await temporary();
    await mkdir(join(root, 'src'));
    await Promise.all(
      Object.entries(files[target]).map(([file, text]) => writeFile(join(root, file), text)),
    );
    const project = { root, target, architectureOnly: true };
    const index = new BackendImpactIndex();
    const { graph } = await impactSnapshot(project, index);
    const selected = graph.nodes.find((n) => n.kind === 'logic' && n.location.file === file)!;
    expect(affectedTests(graph, selected.id).map((n) => n.label)).toEqual([label]);
    await appendFile(join(root, file), target === 'python' ? '# saved edit\n' : '// saved edit\n');
    const refreshed = await impactSnapshot(project, index);
    expect(refreshed.graph.revision).not.toBe(graph.revision);
    expect(refreshed).toEqual(await impactSnapshot(project));
  },
);

it('rejects projects outside the selected folder and explains missing Python sources', async () => {
  const [root, workspaceRoot] = await Promise.all([temporary(), temporary()]);
  await expect(impactSnapshot({ root, workspaceRoot, target: 'rust' })).rejects.toThrow(
    /inside the canonical/,
  );
  await expect(impactSnapshot({ root, target: 'python', architectureOnly: true })).rejects.toThrow(
    /No Python sources/,
  );
});

it('keeps the selection inside apps/api when only that folder is open', async () => {
  const workspace = join(await temporary(), 'shop');
  await createConfiguredWorkspace(
    workspace,
    workspaceChoice({ target: 'typescript', mode: 'hybrid', apps: ['seller'] }),
    {},
  );
  const root = join(workspace, 'apps/api');
  const snapshot = await impactSnapshot({
    root,
    target: 'typescript',
    workspaceRoot: root,
    standalone: true,
  });
  expect(snapshot.root).toBe(root);
  expect(snapshot.graph.nodes.some((node) => node.id === 'orders/operation/annotate')).toBe(true);
  expect(snapshot.graph.nodes.some((node) => node.location.file.startsWith('apps/'))).toBe(false);
});
