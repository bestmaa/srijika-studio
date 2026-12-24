import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  realpath,
  rm,
  symlink,
  readdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { it, expect, onTestFinished, vi } from 'vitest';
import { compareWorkspaces } from '../../packages/developer-engine/src';
import { runSrijikaCli } from '../../packages/cli/src/cli';

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'workspace-compare-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const before = join(root, 'before'),
    after = join(root, 'after');
  async function save(dir: string, file: string, source: string) {
    const path = join(dir, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source);
  }
  for (const dir of [before, after]) {
    const old = dir === before;
    await save(
      dir,
      'srijika.workspace.json',
      JSON.stringify({
        version: 3,
        apps: [
          { id: 'catalog', root: 'apps/catalog', kind: 'api', mount: '/catalog' },
          { id: 'view', root: 'apps/view', kind: 'react' },
          { id: 'kit', root: 'packages/kit', kind: 'package' },
        ],
      }),
    );
    await save(dir, 'apps/catalog/srijika.database.json', '{}');
    await save(
      dir,
      'apps/catalog/src/features/orders/orders.resource.ts',
      `export default {
      id:'orders',
      fields:{id:{type:'uuid',primary:true},${old ? "note:{type:'text',writable:true}," : ''}internal_code:{type:'integer',private:true}},
      operations:{list:{policy:'staff'}}
    } as const;`,
    );
    await save(
      dir,
      'apps/catalog/src/routes.ts',
      old ? "app.get('/health',check);" : "app.get('/status',check);",
    );
    await save(dir, 'apps/view/srijika.config.json', '{}');
    await save(
      dir,
      'apps/view/src/read.ts',
      `import {load as read} from '@demo/kit';
      export const get=()=>read('id');
      fetch('/catalog/api/orders');
      fetch('/catalog/health');
    `,
    );
    await save(dir, 'apps/view/src/read.test.ts', "import './read.js';");
    await save(dir, 'apps/view/src/other.ts', "import {stable} from '@demo/kit'; stable();");
    await save(
      dir,
      'packages/kit/package.json',
      JSON.stringify({
        name: '@demo/kit',
        exports: { '.': './index.js', ...(old && { './legacy': './legacy.js' }) },
      }),
    );
    await save(
      dir,
      'packages/kit/tsconfig.json',
      JSON.stringify({ compilerOptions: { paths: { '@lib/*': ['src/*'] } } }),
    );
    await save(
      dir,
      'packages/kit/index.ts',
      `export {loadOrder as load, stable, Order} from '@lib/core';
      export * from './cycle.js';
      export {fetchOrder as ${old ? 'request' : 'requestOrder'}} from './renamed.js';`,
    );
    await save(
      dir,
      'packages/kit/src/core.ts',
      `
      export function loadOrder(id:string${old ? '' : ', currency:string'}):string { return id; }
      export function stable():boolean { return ${old ? 'true' : 'false'}; }
      export interface Order {id:string; discount${old ? '?' : ''}:number;${old ? '' : 'memo?:string;'}}
      throw new Error('Project code must not run');
    `,
    );
    await save(
      dir,
      'packages/kit/renamed.ts',
      'export function fetchOrder():string {return "done";}',
    );
    await save(
      dir,
      'packages/kit/cycle.ts',
      "export * from './index.js'; export function cycle():number {return 1;}",
    );
    await save(dir, 'packages/kit/legacy.ts', 'export const legacy:string = "legacy";');
    await save(dir, 'packages/kit/orphan.ts', 'export function candidate():string {return "ok";}');
  }
  return { before, after, save, root };
}

it('compares paired contracts, mounted routes, aliased signatures and cyclic re-exports', async () => {
  const { before, after, root } = await fixture();
  const snapshot = async () =>
    Promise.all(
      (await readdir(root, { recursive: true, withFileTypes: true }))
        .filter((d) => d.isFile())
        .map(async (d) => {
          const path = join(d.parentPath, d.name);
          return [path, await readFile(path, 'utf8')];
        }),
    );
  const original = await snapshot();
  const expected = [
    'catalog::orders/field/note',
    'catalog::GET /catalog/health',
    'kit::@demo/kit#load',
    'kit::@demo/kit#Order.discount',
    'kit::@demo/kit#request',
    'kit::@demo/kit/legacy',
  ];
  const start = performance.now();
  const report = await compareWorkspaces(before, after);
  const elapsed = performance.now() - start;
  const breaking = report.items.filter((f) => f.severity === 'breaking').map((f) => f.subject);
  const verified = expected.filter((key) => breaking.includes(key)).length;
  if (process.env['SRIJIKA_COMPARE_BENCHMARK']) {
    const times = [elapsed];
    for (let run = 0; run < 4; run++) {
      const start = performance.now();
      const repeated = await compareWorkspaces(before, after);
      times.push(performance.now() - start);
      expect(repeated).toEqual(report);
    }
    console.info({
      medianMs: times.sort((a, b) => a - b)[2],
      verified,
      falsePositives: breaking.length - verified,
      totals: report.totals,
    });
  }
  expect(breaking, JSON.stringify(report)).toEqual(expect.arrayContaining(expected));
  expect(breaking).toHaveLength(expected.length);
  expect(JSON.stringify(report)).not.toMatch(/internal_code|Project code must not run/);
  for (const subject of expected.slice(0, 3)) {
    const item = report.items.find((f) => f.subject === subject)!;
    expect(item.callers).toContain('view::file/src/read.test.ts');
    expect(item.callers).not.toContain('view::file/src/other.ts');
    expect(item.side).toBe('before');
  }
  expect(report.items).toContainEqual(
    expect.objectContaining({ subject: 'kit::@demo/kit#Order.memo', severity: 'additive' }),
  );
  expect(report.requiresFullVerification).toBe(true);
  expect(report.totals.review).toBe(0);
  expect(report.items.find((i) => i.subject === 'kit::@demo/kit#load')?.location.file).toBe(
    'packages/kit/src/core.ts',
  );
  const baseline = await compareWorkspaces(before, before);
  expect(baseline.totals).toEqual({ breaking: 0, additive: 0, unknown: 0, review: 1 });
  expect(baseline.items[0]).toMatchObject({
    subject: 'candidate',
    severity: 'review',
    reachability: 'manual-review',
  });
  expect(
    report.items.some((i) => i.subject.includes('stable') || i.subject.includes('cycle')),
  ).toBe(false);
  expect(await snapshot()).toEqual(original);
});

it('marks reflective consumers and unsupported shapes as unknown without suggesting removal', async () => {
  const { before, after, save } = await fixture();
  for (const dir of [before, after]) {
    await save(
      dir,
      'apps/view/src/dynamic.ts',
      "import * as api from '@demo/kit'; Reflect.get(api, name);",
    );
    await save(dir, 'packages/kit/renamed.ts', 'export function fetchOrder<T>(x:T):T {return x;}');
  }
  const report = await compareWorkspaces(before, after);
  expect(report.requiresFullVerification).toBe(true);
  expect(report.totals.review).toBe(0);
  expect(report.items).toContainEqual(
    expect.objectContaining({ severity: 'unknown', node: 'view::file/src/dynamic.ts' }),
  );
  expect(report.items.find((i) => i.subject === 'kit::@demo/kit#load')?.reachability).toBe(
    'unknown',
  );
  const same = await compareWorkspaces(before, before);
  expect(same.totals.breaking).toBe(0);
  expect(same.items).toContainEqual(
    expect.objectContaining({ severity: 'unknown', subject: 'kit::@demo/kit#request' }),
  );
});

it('keeps conditional entry points and unresolved re-exports uncertain', async () => {
  const { before, after, save } = await fixture();
  await save(after, 'packages/kit/index.ts', "export * from './missing.js';");
  await save(
    after,
    'packages/kit/package.json',
    JSON.stringify({
      name: '@demo/kit',
      exports: { '.': './index.js', './legacy': { default: './legacy.js' } },
    }),
  );
  const report = await compareWorkspaces(before, after);
  expect(report.requiresFullVerification).toBe(true);
  expect(
    report.items.some((item) => item.severity === 'breaking' && item.subject.startsWith('kit::')),
  ).toBe(false);
  expect(report.totals.review).toBe(0);
});

it('does not infer a definite route removal from a dynamic registration', async () => {
  const { before, after, save } = await fixture();
  await save(after, 'apps/catalog/src/routes.ts', 'app.get(runtimePath(),check);');
  const result = await compareWorkspaces(before, after);
  expect(
    result.items.find((item) => item.subject === 'catalog::GET /catalog/health')?.severity,
  ).toBe('unknown');
  expect(result.requiresFullVerification).toBe(true);
});

it('binds comparison pages to both revisions and rejects unsafe trees', async () => {
  const { before, after, save } = await fixture();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const args = ['workspace', 'compare', before, after, '--limit', '1', '--json'];
  expect(await runSrijikaCli(args)).toBe(0);
  const page = JSON.parse(String(log.mock.lastCall?.[0])) as Awaited<
    ReturnType<typeof compareWorkspaces>
  >;
  expect(page.items).toHaveLength(1);
  expect(page.nextOffset).toBe(1);
  await expect(runSrijikaCli([...args, '--offset', '1'])).rejects.toThrow(/first/);
  const next = [...args, '--offset', '1', '--revision', page.revision];
  expect(await runSrijikaCli(next)).toBe(0);
  await save(before, 'apps/view/src/new.ts', 'export const x = 1;');
  await expect(runSrijikaCli(next)).rejects.toThrow(/first/);
  await expect(compareWorkspaces(before, after, { limit: 101 })).rejects.toThrow(/limit/);
  await symlink(join(after, 'apps/view/src'), join(after, 'packages/kit/linked'), 'junction');
  await expect(compareWorkspaces(before, after)).rejects.toThrow(/symbolic link/);
});

it('honors a restricted file or a newly private export across both revisions', async () => {
  const { before, after, save } = await fixture();
  await save(
    after,
    'packages/kit/srijika.disclosure.json',
    '{"version":1,"excludeText":["request"]}',
  );
  await expect(compareWorkspaces(before, after)).rejects.toThrow(/disclosure policy/);
  await save(
    after,
    'packages/kit/srijika.disclosure.json',
    '{"version":1,"excludePaths":["src/core.ts"]}',
  );
  await expect(compareWorkspaces(before, after)).rejects.toThrow(/disclosure policy/);
});
