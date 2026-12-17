import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { backendProblems, pythonTypeProblems } from '../src/backend-diagnostics';
import { affectedTests, operationOwner } from '../src/backend-impact-model';
import { impactSnapshot } from '../src/backend-impact-project';
import { userChecker } from '../src/backend-python';
import { backendProjects } from '../src/backend-workspace';

async function folder() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'editor-py-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  async function save(file: string, content: string) {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
    return path;
  }
  return { root, save };
}

it('finds a marked framework project and pinpoints a private import without loading any library', async () => {
  const { root, save } = await folder();
  const marker = await save('srijika.python.json', '{"version":1}');
  await save(
    'src/features/orders/operations/quote/parts/amount.py',
    'def price():\n    return 5\n',
  );
  const path = '..orders.operations.quote.parts.amount';
  const file = await save(
    'src/features/billing/api.py',
    'import flask\r\nfrom ' + path + ' import price\r\n',
  );
  const projects = await backendProjects(root, [marker], vi.fn());
  expect(projects).toMatchObject([{ root, target: 'python', mode: 'architecture-only', marker }]);
  const issues = await backendProblems(root, 'python', 'architecture-only', marker);
  expect(issues.get(file)).toMatchObject([
    {
      code: 'backend/import',
      range: { start: { line: 1, character: 5 }, end: { line: 1, character: 5 + path.length } },
    },
  ]);
  await writeFile(file, 'import flask\n');
  expect((await backendProblems(root, 'python', 'architecture-only', marker)).size).toBe(0);
});

it('opens the selected Python implementation, its declaration and affected tests alongside TypeScript', async () => {
  const { root, save } = await folder();
  await cp(fileURLToPath(new URL('../../../examples/python-gateway/', import.meta.url)), root, {
    recursive: true,
  });
  const file = await save(
    'tests/test_report.py',
    'from worker import summarize\n\ndef test_report():\n    assert callable(summarize)\n',
  );
  const registry = join(root, 'srijika.bindings.json');
  expect((await backendProjects(root, [registry], vi.fn()))[0]?.targets).toEqual([
    'typescript',
    'python',
  ]);
  const { graph } = await impactSnapshot({ root, target: 'python', standalone: true });
  const id = 'orders/operation/summary';
  const operation = graph.nodes.find((n) => n.id === id)!;
  expect(operation.location.file).toBe('src/features/orders/orders.resource.ts');
  expect(operationOwner(graph, operation)?.location).toMatchObject({
    file: 'src/features/orders/operations/summary/summary.py',
    line: 5,
    column: 5,
  });
  const [test] = affectedTests(graph, id);
  expect(test?.label).toBe('test_report');
  expect(join(root, test!.location.file)).toBe(file);
  expect(test?.location.line).toBe(3);
  const source = await readFile(registry, 'utf8');
  const last = source.lastIndexOf('"summary"');
  const broken = source.slice(0, last) + '"missing"' + source.slice(last + '"summary"'.length);
  await writeFile(registry, broken);
  const problem = (await backendProblems(root, 'python', 'managed', registry)).get(registry)?.[0];
  expect(problem?.code).toEqual('backend/bindings');
  const line = broken.split('\n').findIndex((s) => s.includes('"missing"'));
  const character = broken.split('\n')[line]!.indexOf('"missing"');
  expect(problem?.range).toMatchObject({
    start: { line, character },
    end: { line, character: character + 9 },
  });
});

it('never takes a checker executable from a project and skips it in restricted mode', () => {
  const setting = {
    workspaceValue: '/project/hook',
    workspaceFolderValue: '/project/other',
    globalValue: '/trusted/check',
  };
  expect(userChecker(false, setting)).toBeUndefined();
  expect(userChecker(true, { ...setting, globalValue: undefined })).toBeUndefined();
  expect(userChecker(true, setting)).toBe('/trusted/check');
});

it('maps an optional strict checker failure to the marker and a type failure to the exact source token', async () => {
  const { root, save } = await folder();
  const marker = await save('srijika.python.json', '{"version":1}');
  const file = await save('app.py', 'def price(grams: int) -> str:\r\n    return grams\r\n');
  const unavailable = await pythonTypeProblems(root, marker, join(root, 'not-here'));
  expect(unavailable.get(marker)?.[0]).toMatchObject({
    code: 'backend/python-checker',
    severity: 1,
  });
  const checker = fileURLToPath(
    new URL('../../../packages/developer-engine/node_modules/pyright/index.js', import.meta.url),
  );
  const errors = await pythonTypeProblems(root, marker, checker);
  expect(errors.get(file)?.[0]).toMatchObject({
    code: 'backend/python-types',
    range: { start: { line: 1, character: 11 }, end: { line: 1, character: 16 } },
  });
  await writeFile(file, 'def price(grams: int) -> str:\n    return str(grams)\n');
  expect((await pythonTypeProblems(root, marker, checker)).size).toBe(0);
}, 60000);
