import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { backendProblems } from '../src/backend-diagnostics';

async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'backend-diagnostics-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  async function save(file: string, source: string) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), source);
  }
  await Promise.all(Object.entries(files).map(([path, source]) => save(path, source)));
  return { root, save };
}

const go = 'module example.org/shop\ngo 1.22\n';
const rust = '[package]\nname="orders"\nversion="0.1.0"\nedition="2024"';
const registry = 'srijika.bindings.json';
const resource = 'src/features/orders/orders.resource.ts';
const declaration =
  "export default {id:'orders',fields:{id:{type:'uuid',primary:true}},operations:{read:{policy:'reader'}}};";

it.each([
  ['typescript', 'src/features/orders/total.ts', 'export const first = 0;', 'export const n$ = 1;'],
  ['rust', 'src/lib.rs', 'pub fn start() {}', 'const _: i32 = 1;'],
  ['go', 'main.go', 'package main', 'const _ = 1'],
] as const)(
  'finds the first excess %s line in a standalone package without any runtime',
  async (target, file, first, line) => {
    const statements = Array.from({ length: 29 }, (_, i) => line.replace('$', String(i)));
    const { root, save } = await project({
      [file]: [first, '// skipped', '', ...statements].join('\r\n'),
    });
    const findings = await backendProblems(root, target, 'architecture-only');
    expect([...findings]).toMatchObject([
      [
        join(root, file),
        [
          {
            source: 'Srijika Backend',
            code: 'backend/line-limit',
            range: {
              start: { line: 30, character: 0 },
              end: { line: 30, character: statements[27]!.length },
            },
          },
        ],
      ],
    ]);
    await save(file, first);
    expect((await backendProblems(root, target, 'architecture-only')).size).toBe(0);
  },
);

it('uses the selected Go package and highlights a private import with UTF-16 offsets', async () => {
  const file = 'features/billing/entry.go';
  const prefix = 'import /* 🍽️ */ _ ';
  const specifier = '"example.org/shop/features/orders"';
  const { root } = await project({
    'go.mod': go,
    'Cargo.toml': rust,
    'features/orders/entry.go': 'package orders\n',
    [file]: 'package billing\r\n' + prefix + specifier + '\r\n',
  });
  const findings = await backendProblems(root, 'go', 'architecture-only');
  expect(findings.get(join(root, file))).toMatchObject([
    {
      code: 'backend/import',
      range: {
        start: { line: 1, character: prefix.length },
        end: { line: 1, character: prefix.length + specifier.length },
      },
    },
  ]);
});

it('distinguishes inline Rust owners and clears old paths after renames', async () => {
  const file = 'src/lib.rs';
  const { root } = await project({
    'Cargo.toml': rust,
    [file]: [
      'mod features {',
      '  pub mod orders { pub fn place(){} }',
      '  pub mod stock { use super::orders as sales; fn test() { sales::place() } }',
      '}',
    ].join('\n'),
  });
  const check = () => backendProblems(root, 'rust', 'architecture-only');
  expect((await check()).get(join(root, file))).toMatchObject([
    { code: 'backend/import', range: { start: { line: 2, character: 22 } } },
    { code: 'backend/import', range: { start: { line: 2, character: 58 } } },
  ]);
  await rename(join(root, file), join(root, 'src/main.rs'));
  const next = await check();
  expect(next.has(join(root, file))).toBe(false);
  expect(next.get(join(root, 'src/main.rs'))).toHaveLength(2);
});

it.each([
  [
    'typescript',
    'src/shared/access/index.ts',
    'export function staff(){}\nexport function login(){}',
  ],
  ['rust', 'src/shared/access/mod.rs', 'pub fn staff(){}\npub fn login(){}'],
  ['go', 'src/shared/access/check.go', 'package access\nfunc staff(){}\nfunc login(){}'],
] as const)(
  'anchors %s binding failures to the exact JSON value and clears them after repair',
  async (target, file, source) => {
    const { root, save } = await project({ [file]: source, [resource]: declaration });
    function config(replacement: string, symbol: string) {
      const selected = {
        policies: { reader: { file: replacement, symbol } },
        providers: { authenticate: { file, symbol: 'login' } },
      };
      return JSON.stringify({ version: 1, targets: { [target]: selected } }, null, 2).replaceAll(
        '\n',
        '\r\n',
      );
    }
    const check = () => backendProblems(root, target, 'hybrid');
    for (const [body, token] of [
      [config(file, 'missing'), '"missing"'],
      [
        config(file.replace('access', 'deleted'), 'staff'),
        JSON.stringify(file.replace('access', 'deleted')),
      ],
    ] as const) {
      await save(registry, body);
      const line = body.split('\r\n').findIndex((s) => s.includes(token));
      const character = body.split('\r\n')[line]!.indexOf(token);
      const findings = await check();
      expect(findings.get(join(root, registry))).toMatchObject([
        {
          code: 'backend/bindings',
          range: { start: { line, character }, end: { line, character: character + token.length } },
        },
      ]);
    }
    await save(registry, config(file, 'staff'));
    expect([...(await check())]).toEqual([]);
  },
);

it('keeps managed binding failures when a native analyzer reports an unusable manifest', async () => {
  const { root } = await project({
    'Cargo.toml': '***',
    [resource]: declaration,
    [registry]: JSON.stringify({
      version: 1,
      targets: {
        rust: { providers: { authenticate: { file: 'src/shared/auth/mod.rs', symbol: 'login' } } },
      },
    }),
  });
  const findings = await backendProblems(root, 'rust', 'managed');
  expect(findings.get(join(root, 'Cargo.toml'))?.[0]?.code).toBe('backend/inspection');
  expect(findings.get(join(root, registry))?.[0]?.code).toBe('backend/bindings');
});

it('explains unavailable analyzers on the selected workspace marker without invoking a server', async () => {
  const { root } = await project({ 'apps/api/other.py': 'raise ValueError()' });
  const marker = join(root, 'srijika.backend.json');
  const findings = await backendProblems(
    join(root, 'apps/api'),
    'python',
    'architecture-only',
    marker,
  );
  const problem = findings.get(marker)?.[0];
  expect(problem?.code).toBe('backend/unsupported');
  expect(problem?.message).toContain('without a server');
});

it('uses the workspace marker when a managed binding file is absent', async () => {
  const { root } = await project({
    'srijika.backend.json': '{}',
    'apps/api/src/lib.rs': 'pub fn check() {}',
    ['apps/api/' + resource]: declaration,
  });
  const marker = join(root, 'srijika.backend.json');
  const results = await backendProblems(join(root, 'apps/api'), 'rust', 'managed', marker);
  expect([...results]).toMatchObject([[marker, [{ code: 'backend/bindings' }]]]);
});
