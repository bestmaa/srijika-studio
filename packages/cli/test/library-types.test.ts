import { mkdtemp, mkdir, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { checkLibraryTypes, runLibraryTypes } from '../src/library-types.js';

async function project() {
  const root = await mkdtemp(join(tmpdir(), 'library-types-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return root;
}

it('checks declared props, callbacks and missing imports without running the package or emitting files', async () => {
  const root = await project();
  const app = join(root, 'web');
  await mkdir(app);
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({ files: [], references: [{ path: './web' }] }),
  );
  await writeFile(
    join(app, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        jsx: 'preserve',
        types: [],
        skipLibCheck: true,
        strict: false,
        noCheck: true,
        noImplicitAny: false,
        strictFunctionTypes: false,
        noEmit: false,
      },
    }),
  );
  await writeFile(
    join(app, 'sdk.d.ts'),
    `
    declare namespace JSX { interface Element { value: string } }
    declare module '@sample/maps' {
      export function Map(props: { venue: string; onReady?: (event: string) => void }): JSX.Element;
    }`,
  );
  const input = join(app, 'Map.ui.tsx');
  const header = "import { Map as IndoorMap } from '@sample/maps';\n";
  await writeFile(
    input,
    header + '<IndoorMap venue="lobby" onReady={name=>name.toUpperCase()} />;',
  );
  expect(checkLibraryTypes(root)).toMatchObject({ ok: true, checkedFiles: 1, projects: 2 });
  await writeFile(
    input,
    header +
      [
        '<IndoorMap />;',
        '<IndoorMap venue={3}/>;',
        '<IndoorMap venue="lobby" onReady={(event: number) => event}/>;',
        "import 'missing-sdk';",
        "import { Floor } from 'missing-sdk';",
      ].join('\n'),
  );
  const result = checkLibraryTypes(root);
  expect(result.ok).toBe(false);
  for (const line of [2, 3, 4, 6])
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ file: 'web/Map.ui.tsx', line }),
    );
  expect(result.diagnostics.at(-1)?.message).toContain('type declarations');
  expect((await readdir(app)).sort()).toEqual(['Map.ui.tsx', 'sdk.d.ts', 'tsconfig.json']);
}, 20000);

it('fails closed when a config is missing or only declarations are checked', async () => {
  const root = await project();
  expect(checkLibraryTypes(root).ok).toBe(false);
  await writeFile(
    join(root, 'tsconfig.json'),
    '{"compilerOptions":{"types":[],"skipLibCheck":true}}',
  );
  await writeFile(join(root, 'only.d.ts'), 'declare const name: string;');
  expect(checkLibraryTypes(root).diagnostics[0]?.code).toBe('NO_INPUTS');
});

it('refuses external project references and suppresses withheld details in text and JSON', async () => {
  const root = await project();
  const app = join(root, 'app');
  await mkdir(app);
  await writeFile(
    join(app, 'tsconfig.json'),
    JSON.stringify({ files: [], references: [{ path: '../outside' }] }),
  );
  const blocked = checkLibraryTypes(app);
  expect(blocked.diagnostics).toContainEqual(expect.objectContaining({ code: 'PROJECT_LIMIT' }));
  expect(JSON.stringify(blocked)).not.toContain('outside');
  await writeFile(
    join(app, 'tsconfig.json'),
    '{"compilerOptions":{"types":[],"skipLibCheck":true}}',
  );
  await writeFile(
    join(app, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludeText: ['private_example'] }),
  );
  await writeFile(join(app, 'input.ts'), 'const state: "active" = "private_example";');
  const out = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    for (const json of [true, false]) {
      out.mockClear();
      expect(await runLibraryTypes(app, json)).toBe(1);
      expect(JSON.stringify(out.mock.calls)).not.toContain('private_example');
      expect(JSON.stringify(out.mock.calls)).toContain('[withheld]');
    }
  } finally {
    out.mockRestore();
  }
}, 20000);

it('checks current project references even with absent or stale built declarations', async () => {
  const root = await project();
  for (const name of ['app', 'core']) {
    await mkdir(join(root, name));
    await writeFile(
      join(root, name, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          composite: true,
          types: [],
          skipLibCheck: true,
          disableSourceOfProjectReferenceRedirect: true,
        },
        files: ['index.ts'],
        references: name === 'app' ? [{ path: '../core' }] : [],
      }),
    );
  }
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({ files: [], references: [{ path: './app' }] }),
  );
  await writeFile(
    join(root, 'app/index.ts'),
    "import { core } from '../core/index'; export const app: number = core;",
  );
  await writeFile(join(root, 'core/index.ts'), 'export const core = 1;');
  expect(checkLibraryTypes(root).diagnostics).toEqual([]);
  await writeFile(join(root, 'core/index.d.ts'), 'export declare const core = 1;');
  await writeFile(join(root, 'core/index.ts'), "export const core = 'new';");
  expect(checkLibraryTypes(root).diagnostics).toContainEqual(
    expect.objectContaining({ file: 'app/index.ts', code: 'TS2322' }),
  );
}, 20000);

it('withholds inferred values when an input reaches a sibling by relative import', async () => {
  const root = await project();
  const app = join(root, 'app');
  await mkdir(app);
  await writeFile(
    join(app, 'tsconfig.json'),
    '{"files":["entry.ts"],"compilerOptions":{"types":[],"skipLibCheck":true}}',
  );
  await writeFile(
    join(app, 'entry.ts'),
    "import { state } from '../sibling'; export const key: 'active' = state;",
  );
  await writeFile(join(root, 'sibling.ts'), "export const state='sibling-private-value';");
  const report = checkLibraryTypes(app);
  expect(report.diagnostics[0]?.code).toBe('OUTSIDE_ROOT');
  expect(JSON.stringify(report)).not.toContain('sibling-private-value');
});
