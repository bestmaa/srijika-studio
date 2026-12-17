import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, vi, onTestFinished } from 'vitest';
import {
  BackendImpactIndex,
  loadBackendImpact,
  planBackendMigration,
  traceImpact,
  applyModules,
  planModules,
} from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

const cases = [
  ['typescript', 'annotate', 'annotate.action.ts'],
  ['go', 'cancel', 'cancel.go'],
  ['rust', 'cancel', 'mod.rs'],
] as const;
async function put(path: string, source: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, source);
}
it.each(cases)(
  'joins changes to fields, actions, private parts, permissions and tests for %s',
  async (target, name, filename) => {
    const parent = await realpath(await mkdtemp(join(tmpdir(), 'impact-target-')));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    onTestFinished(async () => {
      log.mockRestore();
      await rm(parent, { recursive: true, force: true });
    });
    const root = join(parent, 'project'),
      api = join(root, 'apps/api');
    expect(
      await runSrijikaCli([
        'backend',
        'workspace',
        'create',
        root,
        '--target',
        target,
        '--mode',
        'hybrid',
        '--database',
        'sqlite',
        '--apps',
        'admin,seller',
      ]),
    ).toBe(0);
    const options = { app: 'api' };
    const settings = await planModules(root, 'settings', options);
    await applyModules(root, 'settings', settings.planId, options);
    const resource = join(api, 'src/features/orders/orders.resource.ts');
    const action = 'src/features/orders/operations/' + name + '/' + filename;
    const handler = join(api, action);
    if (target === 'typescript') {
      const declaration = (await readFile(resource, 'utf8')).replace(
        'fields: {',
        'fields: {status:{type:"text",filter:true},',
      );
      await writeFile(resource, declaration);
      await put(
        join(api, 'tests/annotate.test.ts'),
        "import { annotate } from '../" +
          action +
          "';\nexport const test = () => typeof annotate === 'function';\n",
      );
    } else if (target === 'rust') {
      await appendFile(handler, '\n#[test]\nfn tests_cancel(){ let _ = cancel; }\n');
    } else {
      await put(
        join(dirname(handler), 'cancel_test.go'),
        'package cancel\nimport "testing"\nfunc TestCancel(t *testing.T) { _ = Cancel }\n',
      );
    }
    await planBackendMigration(api, { target });
    const operation = 'orders/operation/' + name;
    const implementation = 'orders/implementation/' + name;
    const file = 'tests/dispatch.md';
    await put(join(root, file), 'External dispatch test\n');
    await put(
      join(root, 'srijika.connections.json'),
      JSON.stringify({
        version: 1,
        nodes: [{ id: 'test/dispatch', kind: 'test', file, line: 1, label: 'Dispatch test' }],
        edges: [
          {
            from: 'test/dispatch',
            to: operation,
            reason: 'Exercises dynamic dispatch',
            file,
            line: 1,
          },
        ],
      }),
    );
    const gateway = {
      mode: 'http',
      input: { id: 'text' },
      output: { total: 'integer' },
      operations: ['orders.' + name],
    };
    await put(
      join(api, 'srijika.gateways.json'),
      JSON.stringify({ version: 1, gateways: { quote: gateway } }, null, 2),
    );
    const index = new BackendImpactIndex();
    async function rebuild() {
      const cached = await loadBackendImpact(root, index);
      expect(cached.graph).toEqual((await loadBackendImpact(api)).graph);
      return cached.graph;
    }
    const first = await rebuild();
    const byId = (id: string) => first.nodes.find((n) => n.id === id);
    const source = first.nodes.find(
      (n) => n.location.file === 'apps/api/' + action && n.id.startsWith('file/'),
    )!;
    expect(source).toBeDefined();
    const ids = traceImpact(first, 'orders/field/status', 'downstream', { limit: 100 }).items.map(
      (i) => i.node.id,
    );
    expect(ids).toEqual(
      expect.arrayContaining([
        operation,
        'orders/client/' + name,
        'screen/admin/orders',
        'migration/000001',
        'test/dispatch',
      ]),
    );
    const up = traceImpact(first, operation, 'upstream', { limit: 100 }).items;
    expect(up.map((i) => i.node.id)).toEqual(
      expect.arrayContaining(['orders/grant/' + name, 'gateway/quote', implementation, source.id]),
    );
    expect(byId('module/settings')?.kind).toBe('shared');
    const moduleSources = traceImpact(first, 'settings/field/value', 'downstream', { limit: 100 });
    expect(
      moduleSources.items.some((i) => i.node.location.file.includes('/shared/modules/settings/')),
    ).toBe(true);
    expect(byId(implementation)?.location.line).toBeGreaterThan(1);
    for (const { path } of up)
      for (const edge of path) {
        expect(edge.reason.length).toBeGreaterThan(2);
        expect(edge.location.line).toBeGreaterThan(0);
        expect(edge.location.column).toBeGreaterThan(0);
      }
    if (target !== 'typescript') {
      expect(source.id).not.toMatch(/\.go|\.rs|features|apps\//);
      expect(up.some((i) => i.node.location.file.includes('shipping'))).toBe(true);
      expect(up.some((i) => i.node.id === 'provider/authenticate')).toBe(true);
      const loc = byId(implementation)!.location;
      const manifest = await readFile(join(root, loc.file), 'utf8');
      expect(manifest.slice(loc.start, loc.end).toLowerCase()).toBe('"cancel"');
    }
    const alias = first.nodes.find(
      (n) => n.kind === 'route' && n.label === 'GET /api/tickets/:id',
    )!;
    const grantUsers = traceImpact(first, 'orders/grant/read', 'downstream', { limit: 100 });
    expect(grantUsers.items.some((i) => i.node.id === alias.id)).toBe(true);
    const tests = traceImpact(first, source.id, 'downstream', { limit: 100 }).items.filter(
      (i) => i.node.kind === 'test',
    );
    expect(
      tests.some((t) => t.node.id !== 'test/dispatch' && /cancel|annotate/i.test(t.node.label)),
    ).toBe(true);
    const call = [
      'backend',
      'impact',
      root,
      '--target',
      target,
      '--node',
      operation,
      '--limit',
      '50',
      '--json',
    ];
    for (const direction of ['upstream', 'downstream']) {
      expect(await runSrijikaCli([...call, '--direction', direction])).toBe(0);
      const page = JSON.parse(String(log.mock.lastCall?.[0])) as {
        revision: string;
        tests: string[];
        items: { node: { id: string } }[];
      };
      expect(page.revision).toBe(first.revision);
      if (direction === 'downstream') expect(page.tests).toContain('test/dispatch');
      else expect(page.items.map((i) => i.node.id)).toContain(implementation);
    }
    expect(
      first.edges
        .filter((e) => e.location.start === undefined || e.location.end === undefined)
        .map((e) => e.reason),
    ).toEqual([]);
    if (target === 'go') {
      const edge = first.edges.find(
        (e) => e.reason === 'Go package import' && e.location.file.endsWith('cancel.go'),
      )!;
      const sourceText = await readFile(join(root, edge.location.file), 'utf8');
      expect(sourceText.slice(edge.location.start, edge.location.end)).toContain(
        '/shared/shipping',
      );
    }
    const before = await readFile(resource, 'utf8');
    const revised = before.replace(/status:\s*\{([^}]*)filter:\s*true/u, 'status: {$1filter:false');
    expect(revised).not.toEqual(before);
    await writeFile(resource, revised);
    const fieldChange = await rebuild();
    expect(fieldChange.revision).not.toBe(first.revision);
    expect(fieldChange.nodes.some((n) => n.id === 'orders/filter/status')).toBe(false);
    const code = await readFile(handler, 'utf8');
    const revisedCode = code.replace(
      target === 'typescript' ? 'Order unavailable' : 'cancelled',
      target === 'typescript' ? 'Missing order' : 'closed',
    );
    expect(revisedCode).not.toBe(code);
    await writeFile(handler, revisedCode);
    const actionChange = await rebuild();
    if (target === 'go') {
      const file = 'src/shared/provider/storage.go';
      const manifest = join(api, 'srijika.module-providers.json');
      await put(join(api, file), 'package provider\nfunc Store() {}\n');
      await put(manifest, JSON.stringify({ version: 1, files: { file, symbol: 'Store' } }));
      const plan = await planModules(root, 'file-upload', options);
      await applyModules(root, 'file-upload', plan.planId, options);
      const installed = await rebuild();
      expect(
        traceImpact(installed, 'module/file-upload', 'upstream', { limit: 100 }).items.some((i) =>
          i.node.location.file.endsWith(file),
        ),
      ).toBe(true);
      await rm(manifest);
      const missing = await rebuild();
      expect(missing.nodes).toContainEqual(
        expect.objectContaining({ kind: 'uncertain', id: 'uncertain/provider/files' }),
      );
    }
    expect(actionChange.revision).not.toBe(fieldChange.revision);
    expect(actionChange.nodes.some((n) => n.id === implementation)).toBe(true);
    expect(() =>
      traceImpact(actionChange, operation, 'upstream', { revision: first.revision }),
    ).toThrow(/Stale/);
  },
  90000,
);
