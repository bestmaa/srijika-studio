import { access, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { inspectPythonTypes } from '../src/backend/python-types.js';

const example = fileURLToPath(new URL('../../../examples/python-types', import.meta.url));
const checker = fileURLToPath(new URL('../node_modules/pyright/index.js', import.meta.url));
const generated = '.srijika/generated/backend/python/srijika_app/orders.py';
const shipping = 'src/features/orders/shipping.py';
const contracts = 'src/shared/contracts.py';

async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'strict typing ')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await Promise.all(
    Object.entries(files).map(async ([name, source]) => {
      const dest = join(root, name);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, source);
    }),
  );
  return root;
}

it('accepts standard-library structural and async bindings', async () => {
  const report = await inspectPythonTypes(example, checker);
  expect(report).toEqual({
    target: 'python',
    profile: 'strict',
    files: [shipping, contracts],
    diagnostics: [],
  });
}, 60000);

it('includes generated types and third-party stubs without loading the application or its configuration', async () => {
  const root = await project({
    'typings/carrier.pyi': 'def label(grams: int) -> str: ...\n',
    [generated]: 'from typing import TypedDict\nclass Box(TypedDict):\n    grams: int\n',
    'src/main.py':
      'from carrier import label\nfrom srijika_app.orders import Box\ndef post(box: Box) -> str:\n    return label(box["grams"])\nraise RuntimeError("never run")\n',
    'pyrightconfig.json': '{"exclude":["**"],"typeCheckingMode":"off"}',
  });
  const result = await inspectPythonTypes(root, checker);
  expect(result.diagnostics).toEqual([]);
  expect(result.files.sort()).toEqual([generated, 'src/main.py', 'typings/carrier.pyi']);
  await writeFile(join(root, generated), 'def wrong() -> int:\n    return "bad"\n');
  const failed = await inspectPythonTypes(root, checker);
  expect(failed.diagnostics.find((d) => d.file === generated && d.line === 2)?.message).toContain(
    'reportReturnType',
  );
}, 100000);

it('locates missing annotations, unsafe optionals, missing arguments and invalid bindings', async () => {
  const source = [
    'from shared.contracts import Order, PriceProvider, Shipment',
    'def missing(value):',
    '    return value',
    'def wrong(grams: int) -> str:',
    '    return grams',
    'def send(order: Order, grams: int) -> str:',
    '    return order["note"].upper()',
    'fee: PriceProvider = wrong',
    'delivery: Shipment = send',
    'print(wrong())',
    'async def unnamed(x: str):',
    '    return x',
  ].join('\r\n');
  const root = await project({});
  await cp(example, root, { recursive: true });
  await writeFile(join(root, shipping), source);
  const { diagnostics } = await inspectPythonTypes(root, checker);
  for (const [line, rule, token] of [
    [2, 'backend/python-return-type', 'missing'],
    [2, 'reportMissingParameterType', 'value'],
    [5, 'reportReturnType', 'grams'],
    [7, 'reportOptionalMemberAccess', 'upper'],
    [8, 'reportAssignmentType', 'wrong'],
    [9, 'reportAssignmentType', 'send'],
    [10, 'reportCallIssue', 'wrong()'],
    [11, 'backend/python-return-type', 'unnamed'],
  ] as const) {
    const item = diagnostics.find(
      (d) => d.line === line && (d.code === rule || d.message.includes(rule)),
    );
    expect(item, JSON.stringify(diagnostics)).toMatchObject({
      file: shipping,
      line,
      column: source.split('\r\n')[line - 1]!.lastIndexOf(token) + 1,
    });
    expect(source.slice(item!.start, item!.end)).toBe(token);
  }
}, 60000);

it('checks a generated package without a handwritten module', async () => {
  const root = await project({ [generated]: 'def amount() -> int:\n    return 8\n' });
  const result = await inspectPythonTypes(root, checker);
  expect(result.files).toEqual([generated]);
  expect(result.diagnostics).toEqual([]);
}, 60000);

it('isolates sources and cleans up the snapshot after failure', async () => {
  const root = await project({ 'app.py': 'a: int = 7\n', 'private.txt': 'not a source' });
  let snapshot = '';
  await expect(
    inspectPythonTypes(root, async ({ directory, project }) => {
      snapshot = directory;
      expect(directory).not.toBe(root);
      expect(await readFile(join(directory, 'app/app.py'), 'utf8')).toBe('a: int = 7\n');
      expect(JSON.parse(await readFile(project, 'utf8'))).toMatchObject({
        typeCheckingMode: 'strict',
        include: ['app/app.py'],
      });
      await expect(access(join(directory, 'app/private.txt'))).rejects.toThrow();
      throw new Error('checker stopped');
    }),
  ).rejects.toThrow('checker stopped');
  expect(snapshot).toBeTruthy();
  await expect(access(snapshot)).rejects.toThrow();
});

it('rejects missing inputs and untrusted or inconsistent output', async () => {
  const empty = await project({});
  await expect(inspectPythonTypes(empty, checker)).rejects.toThrow(/No Python sources/);
  const root = await project({ 'app.py': 'x: int = 0\n' });
  await expect(inspectPythonTypes(root, './check')).rejects.toThrow(/absolute/);
  const clean = { summary: { filesAnalyzed: 1, errorCount: 0 }, generalDiagnostics: [] };
  for (const [status, report] of [
    [0, {}],
    [1, clean],
    [0, { ...clean, summary: { filesAnalyzed: 0, errorCount: 0 } }],
  ] as const) {
    await expect(
      inspectPythonTypes(root, () => Promise.resolve({ status, report })),
    ).rejects.toThrow(/Python type/);
  }
  const point = (character: number) => ({ line: 0, character });
  for (const [file, start, end] of [
    ['../other.py', 0, 1],
    ['app/app.py', 1, 0],
    ['app/app.py', 0, 100],
  ] as const) {
    const generalDiagnostics = [
      {
        file,
        message: 'error',
        severity: 'error',
        range: { start: point(start), end: point(end) },
      },
    ];
    const report = { summary: { filesAnalyzed: 1, errorCount: 1 }, generalDiagnostics };
    await expect(
      inspectPythonTypes(root, () => Promise.resolve({ status: 1, report })),
    ).rejects.toThrow(/diagnostic/);
  }
});

it('launches a configured JavaScript checker in Node mode from a desktop extension host', async () => {
  const root = await project({ 'app.py': 'count: int = 2\n' });
  const entry = join(root, 'checker.cjs');
  await writeFile(
    entry,
    'if(process.env.ELECTRON_RUN_AS_NODE!=="1")process.exit(3); console.log(JSON.stringify({generalDiagnostics:[],summary:{filesAnalyzed:1,errorCount:0}}));',
  );
  const previous = Object.getOwnPropertyDescriptor(process.versions, 'electron');
  Object.defineProperty(process.versions, 'electron', { configurable: true, value: 'test' });
  try {
    expect((await inspectPythonTypes(root, entry)).diagnostics).toEqual([]);
  } finally {
    if (previous) Object.defineProperty(process.versions, 'electron', previous);
    else Reflect.deleteProperty(process.versions, 'electron');
  }
});
