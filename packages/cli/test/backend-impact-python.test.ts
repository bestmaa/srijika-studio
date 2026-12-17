import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

it('finds callers and dependencies of plain Python code from the CLI without a server', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'cli-python-impact-')));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await writeFile(join(root, 'totals.py'), 'def total():\n    return 1\n');
    await writeFile(
      join(root, 'test_sales.py'),
      'from totals import total\n\ndef test_sales():\n    assert total()==1\n',
    );
    const run = async (mode: string, ...args: string[]) => {
      log.mockClear();
      expect(
        await runSrijikaCli([
          'backend',
          mode,
          root,
          '--architecture-only',
          '--target',
          'python',
          ...args,
        ]),
      ).toBe(0);
      return String(log.mock.calls[0]?.[0]);
    };
    expect(await run('inspect', '--search', 'total')).toContain('"label": "total"');
    expect(await run('impact', '--node', 'file/totals.py')).toContain('"label": "test_sales"');
    expect(
      await run('impact', '--node', 'file/test_sales.py', '--direction', 'upstream'),
    ).toContain('"label": "total"');
  } finally {
    log.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});

it('reads the selected workspace target and supplies only selected screens to the operator graph', async () => {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'mixed-python-impact-')));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const create = async (name: string, ...args: string[]) => {
      const root = join(work, name);
      expect(
        await runSrijikaCli([
          'backend',
          'workspace',
          'create',
          root,
          '--target',
          'python',
          '--database',
          'sqlite',
          '--mode',
          'hybrid',
          '--auth',
          'builtin',
          ...args,
        ]),
      ).toEqual(0);
      return readFile(join(root, 'apps/api/src/main.py'), 'utf8');
    };
    const main = await create('project', '--adapter', 'asgi', '--apps', 'admin,storefront');
    expect(main).toContain('"storefront": ("orders/client/list",)');
    expect(main).toContain('"orders/client/cancel"');
    expect(main).toContain(
      'enabled = os.getenv("SRIJIKA_ADMIN_ENABLED") != "false"\n        roles = Roles(',
    );
    expect(main).toContain('if enabled else None');
    const folder = join(work, 'project');
    for (const [node, direction, contains] of [
      ['orders/operation/cancel', 'upstream', 'src/features/orders/operations/cancel/cancel.py'],
      ['orders/field/note', 'downstream', 'screen/storefront/apps/storefront/app/page.jsx'],
    ] as const) {
      log.mockClear();
      expect(
        await runSrijikaCli([
          'backend',
          'impact',
          folder,
          '--node',
          node,
          '--direction',
          direction,
          '--limit',
          '50',
        ]),
      ).toEqual(0);
      expect(String(log.mock.calls[0]?.[0])).toContain(contains);
    }
    const headless = await create('worker', '--adapter', 'none');
    expect(headless).toContain('graph=None');
    expect(headless).toContain('admin=False');
  } finally {
    log.mockRestore();
    await rm(work, { recursive: true, force: true });
  }
}, 30_000);
