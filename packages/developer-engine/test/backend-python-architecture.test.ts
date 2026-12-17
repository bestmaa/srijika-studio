import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';

async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'python-architecture-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await Promise.all(
    Object.entries(files).map(async ([file, text]) => {
      const path = join(root, file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    }),
  );
  return root;
}
async function check(files: Record<string, string>) {
  return inspectBackendArchitecture(await project(files), 'python');
}
const order = 'src/shop/features/orders';
const quote = order + '/operations/quote';
const money = 'src/shop/shared/money';
const part = quote + '/parts/amount.py';
const entry = quote + '/__init__.py';
const config = 'srijika.python.json';
const projectFiles = {
  [order + '/__init__.py']: 'from .operations.quote import handle as quote\n__all__ = ["quote"]',
  [entry]: 'from .parts import amount as calc\ndef handle(qty):\n    return calc.price(qty)',
  [part]:
    'from ......shared.money import cents as convert\ndef price(qty):\n    return convert(qty * 5)',
  [money + '/__init__.py']: 'from .units import to_cents as cents\n__all__: list[str] = ["cents"]',
  [money + '/units.py']: 'def to_cents(value):\n    return value * 100',
};

it.each([
  ['plain', 'from pathlib import Path\nprint(Path.cwd())'],
  [
    'framework',
    'from flask import Flask\napp = Flask(__name__)\n@app.get("/")\ndef web():\n    return total(2)',
  ],
  ['data', 'import polars as pl\nframe = pl.DataFrame()'],
  ['worker', 'from celery import Celery\nworker = Celery()'],
])(
  'checks the same package, aliases and boundaries offline with a %s entry',
  async (_, application) => {
    const source = 'from shop.features.orders import quote as total\n' + application;
    const budget =
      source +
      '\nmessage = """start\n# literal\nend"""\n' +
      'pass\n'.repeat(25 - source.split('\n').length);
    const files = { ...projectFiles, 'server.py': budget };
    const root = await project(files);
    const result = await inspectBackendArchitecture(root, 'python');
    expect(result.diagnostics).toEqual([]);
    expect(result).toEqual(await inspectBackendArchitecture(root, 'python'));
    expect(result.files).toContainEqual(
      expect.objectContaining({
        path: entry,
        owner: { kind: 'feature', root: quote },
      }),
    );
    expect(result.files).toContainEqual(
      expect.objectContaining({ path: money + '/__init__.py', exports: ['cents'] }),
    );
    expect(
      result.dependencies.filter((d) => d.target.kind === 'local').map((d) => d.target),
    ).toEqual(
      [order + '/__init__.py', entry, part, money + '/__init__.py', money + '/units.py'].map(
        (path) => ({ kind: 'local', path }),
      ),
    );
    expect(result.files.find((f) => f.path === 'server.py')?.meaningfulLines).toBe(28);
    const bad = await check({
      ...files,
      'server.py': budget + 'import other as dependency',
      'other.py': 'import server as service',
      'src/shop/features/billing/api.py':
        'from ..orders.operations.quote.parts.amount import price as tax',
    });
    expect(bad.diagnostics).toMatchObject([
      { file: 'server.py', code: 'backend/line-limit', line: 29 },
      { file: 'server.py', code: 'backend/python-cycle', line: 29 },
      { code: 'backend/import', line: 1, column: 6 },
    ]);
  },
);

it('counts nonblank literal lines including hashes and tracks the UTF-16 span of line 29', async () => {
  const source =
    '# note\r\n\r\nmessage = """text\r\n# literal\r\n\r\n"""  # end\r\n' +
    'value = 1\r\n'.repeat(25);
  const result = await check({ 'ok.py': source, 'past.py': source + 'answer = "💬"\r\n' });
  expect(result.files.map((f) => f.meaningfulLines)).toEqual([28, 29]);
  expect(result.diagnostics).toMatchObject([
    { file: 'past.py', code: 'backend/line-limit', line: 32, column: 1, start: source.length },
  ]);
});

it('distinguishes module cycles, shared cycles and type-only dependencies', async () => {
  const result = await check({
    'a.py': 'import b as renamed',
    'b.py': 'from a import item as value',
    'shared/cents/__init__.py': 'import shared.rate',
    'shared/rate/__init__.py': 'import shared.cents',
    'customer.py': 'from typing import TYPE_CHECKING as static\nif static:\n    import employee',
    'employee.py': 'import customer',
  });
  expect(result.diagnostics.map((d) => d.code)).toEqual([
    'backend/python-cycle',
    'backend/shared-cycle',
  ]);
  expect(result.dependencies.find((d) => d.specifier === 'employee')?.typeOnly).toBe(true);
});

it('enforces single-file ownership, operation siblings and shared entries with renamed imports', async () => {
  const result = await check({
    'features/orders/operations/create.py': 'from .cancel.parts import refund as reimburse',
    'features/orders/operations/cancel/parts/refund.py': 'pass',
    'features/billing.py': 'from features import orders as other',
    'features/orders/__init__.py': 'pass',
    'features/kitchen.py': 'from shared.money import internals as cash',
    'shared/money/internals.py': 'pass',
    'shared/money/__init__.py': 'pass',
    'server.py': 'from features import kitchen\nimport features.billing as billing',
  });
  expect(result.diagnostics.map((d) => [d.file, d.code])).toEqual([
    ['features/billing.py', 'backend/import'],
    ['features/kitchen.py', 'backend/import'],
    ['features/orders/operations/create.py', 'backend/import'],
  ]);
});

it('preserves location through parentheses, aliases and explicit public lists', async () => {
  const content = 'from shared.money import (\n    total as ok,\n    hidden as wrong,\n)';
  const result = await check({
    'shared/money/__init__.py': 'from .units import hidden, total\n__all__ = ("total",)',
    'shared/money/units.py': 'hidden = 2\ntotal = 1',
    'main.py': content,
  });
  expect(result.diagnostics).toMatchObject([
    { file: 'main.py', line: 3, column: 5, code: 'backend/python-export' },
  ]);
  const [issue] = result.diagnostics;
  expect(content.slice(issue!.start, issue!.end)).toBe('hidden');
});

it('checks literal loaders and renamed dynamic imports without evaluating arguments', async () => {
  const file = 'features/a/work.py';
  const other = 'features/b/private.py';
  const body = [
    'import importlib as modules',
    'from importlib import import_module as acquire',
    'load = __import__',
    'modules.import_module(".local", __package__)',
    'acquire("features.b.private")',
    'load(selected)',
    'modules.import_module(f"{secret}")',
  ].join('\n');
  const files = { [file]: body, 'features/a/local.py': 'pass', [other]: 'pass' };
  const result = await check(files);
  expect(result.diagnostics.map((d) => [d.line, d.code])).toEqual([
    [5, 'backend/import'],
    [6, 'backend/python-edge'],
    [7, 'backend/python-edge'],
  ]);
  expect(result.dependencies.find((d) => d.specifier === '.local')?.target).toEqual({
    kind: 'local',
    path: 'features/a/local.py',
  });
  expect(JSON.stringify(result)).not.toContain('secret');
  const reviewed = await check({
    ...files,
    [config]: JSON.stringify({
      version: 1,
      edges: [
        { file, line: 6, targets: [other] },
        { file, line: 7, targets: [] },
      ],
    }),
  });
  expect(reviewed.diagnostics.map((d) => [d.line, d.code])).toEqual([
    [5, 'backend/import'],
    [6, 'backend/import'],
  ]);
});

it('rejects duplicate, stale, outside and missing explicit targets', async () => {
  const edge = { file: 'main.py', line: 1, targets: ['../outside.py', 'missing.py'] };
  const run = (edges: unknown[]) =>
    check({ 'main.py': '__import__(name)', [config]: JSON.stringify({ version: 1, edges }) });
  expect((await run([edge, { ...edge, line: 2 }])).diagnostics.map((d) => d.code)).toEqual([
    'backend/unresolved',
    'backend/unresolved',
    'backend/python-edge',
  ]);
  await expect(run([edge, edge])).rejects.toThrow(/Duplicate Python/);
  await expect(run([{ ...edge, override: true }])).rejects.toThrow(/Expected version/);
});

it('does not hide local misses, source ambiguity or malformed syntax as external imports', async () => {
  const errors = await check({
    'main.py': 'import lib, lib.missing\nfrom ..escape import issue',
    'lib.py': 'pass',
    'src/lib/__init__.py': 'pass',
    'src/bad.py': 'from . import (',
  });
  expect(errors.diagnostics.map((d) => d.code)).toEqual([
    'backend/ambiguous',
    'backend/unresolved',
    'backend/unresolved',
    'backend/syntax',
  ]);
});

it('ignores generated, third-party and environment files, enforcing source budgets', async () => {
  const files = await check({
    '.srijika/generated/skip.py': 'from . import (',
    '.venv/site-packages/private.py': 'pass',
    'src/p.py': 'x = 1',
    'src/p.pyi': 'x: int',
    'src/__pycache__/skip.py': 'pass',
  });
  expect(files.files.map((f) => f.path)).toEqual(['src/p.py']);
  await expect(check({ 'big.py': 'x'.repeat(256 * 1024 + 1) })).rejects.toThrow(/byte/);
  await expect(check({ 'main.js': '' })).rejects.toThrow(/No Python/);
});
it.skipIf(process.platform === 'win32')(
  'never follows a link to Python code outside the project',
  async () => {
    const root = await project({ 'main.py': 'pass' });
    const other = await project({ 'code.py': 'pass' });
    await symlink(other, join(root, 'source'), 'dir');
    await expect(inspectBackendArchitecture(root, 'python')).rejects.toThrow(/symbolic link/);
  },
);

it('checks access through a module alias and respects private re-exports', async () => {
  const result = await check({
    'main.py': 'import shared.money as price\nprint(price.private())\nprice.visible()',
    'shared/money/__init__.py': 'from .units import private, visible\n__all__ = ["visible"]',
    'shared/money/units.py': 'def private(): return 1\ndef visible(): return 2',
  });
  expect(result.diagnostics).toMatchObject([
    { file: 'main.py', code: 'backend/python-export', line: 2, column: 13 },
  ]);
});

it('distinguishes a package member missing from its own initializer from a cycle', async () => {
  const report = await check({ 'pkg/__init__.py': 'from . import absent' });
  expect(report.diagnostics).toMatchObject([{ code: 'backend/unresolved' }]);
});

it('rejects a duplicate owner under two source roots', async () => {
  const report = await check({
    'features/menu/items.py': 'pass',
    'src/features/menu/parts/soup.py': 'pass',
  });
  expect(report.diagnostics).toMatchObject([{ code: 'backend/ambiguous' }]);
});

it('flags file-based loaders even when their arguments are literal strings', async () => {
  const report = await check({
    'main.py': [
      'from importlib.util import spec_from_file_location as load',
      'import runpy as tools',
      'load("mod", "hidden.py")',
      'tools.run_path("outside")',
      'importlib.machinery.SourceFileLoader("mod", "hidden.py")',
    ].join('\n'),
  });
  expect(report.diagnostics.map((d) => d.code)).toEqual(Array(3).fill('backend/python-edge'));
});

it('accepts an empty yield in a generator and keeps checking subsequent imports', async () => {
  const report = await check({
    'lifecycle.py':
      'from contextlib import asynccontextmanager\n@asynccontextmanager\nasync def lifespan(app):\n    async with app:\n        yield  # release on shutdown\n    import features.missing',
    'stream.py': 'def stream():\n    x = (yield)\n    yield\n    yield x',
  });
  expect(report.diagnostics).toMatchObject([
    { file: 'lifecycle.py', code: 'backend/unresolved', line: 6 },
  ]);
  expect(report.files.map((f) => f.meaningfulLines)).toEqual([6, 4]);
});

it.each([
  'yield',
  'class Broken:\n    yield',
  'def f():\n    yield from',
  'def f():\n    yield (',
  'def f():\n    yield if',
])('keeps malformed yield syntax visible in %s', async (source) => {
  const report = await check({ 'broken.py': source });
  expect(report.diagnostics).toMatchObject([{ code: 'backend/syntax' }]);
});
