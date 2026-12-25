import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import { publicContract } from '../src/backend/public-contract.js';
import { operationRoute } from '../src/backend/resource.js';
import { goSdk } from '../src/backend/sdk-go.js';
import { rustSdk } from '../src/backend/sdk-rust.js';

const contract = publicContract({
  resources: [
    {
      id: 'orders',
      fields: {
        id: { type: 'uuid', primary: true },
        note: { type: 'text', writable: true, required: true, filter: true, sort: true },
        count: { type: 'integer', writable: true },
        code: { type: 'text', required: true },
        seen: { type: 'timestamp' },
        type: { type: 'boolean' },
        secret: { type: 'text', private: true },
      },
      operations: Object.fromEntries(
        ['list', 'read', 'create', 'update', 'delete', 'mark-ready'].map((name) => [
          name,
          {
            ...operationRoute('orders', name),
            policy: 'staff',
            ...(name === 'mark-ready' && { input: { sent: { type: 'boolean', required: true } } }),
          },
        ]),
      ),
    },
  ],
});
const run = promisify(execFile);
const fixtures = new URL('../../../tests/fixtures/backend/sdk-consumer/', import.meta.url);

for (const [language, generate] of [
  ['go', goSdk],
  ['rust', rustSdk],
] as const) {
  it(
    'generates deterministic public ' + language + ' bindings and rejects ambiguous spellings',
    () => {
      const files = generate(contract);
      expect(files).toEqual(generate(contract));
      const text = Object.values(files).join('\n');
      expect(text).not.toMatch(/secret|staff|Bearer/i);
      expect(text).toContain('/api/orders/:id/mark-ready');
      const orders = contract.resources['orders']!;
      expect(() =>
        generate({ version: 1, resources: { line_item: orders, line__item: orders } }),
      ).toThrow(/Conflicting/);
      const unsafe = structuredClone(contract);
      unsafe.resources['orders']!.operations['read']!.path = '//example.org/x';
      expect(() => generate(unsafe)).toThrow(/path/);
    },
  );
}

async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sdk-consumer-')));
  onTestFinished(() => rm(root, { force: true, recursive: true }));
  for (const [name, source] of Object.entries(files)) await writeFile(join(root, name), source);
  await copyFile(new URL('responses.json', fixtures), join(root, 'responses.json'));
  return root;
}
it.runIf(process.env['SRIJIKA_TEST_GO'] === '1')(
  'executes a standalone Go client against a local HTTP server',
  async () => {
    const cwd = await project(goSdk(contract));
    await copyFile(new URL('orders_test.go', fixtures), join(cwd, 'orders_test.go'));
    await run('go', ['test', '-count=1', './...'], {
      cwd,
      env: { ...process.env, GOWORK: 'off', GOPROXY: 'off', GOTOOLCHAIN: 'local' },
    });
  },
  120000,
);

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1')(
  'executes standalone Rust consumers with an injected transport',
  async () => {
    const cwd = await project(rustSdk(contract));
    await mkdir(join(cwd, 'tests'));
    await copyFile(new URL('orders.rs', fixtures), join(cwd, 'tests/orders.rs'));
    const env = { ...process.env, RUSTFLAGS: '-Dwarnings', CARGO_TARGET_DIR: join(cwd, 'target') };
    await run('cargo', ['test', '--quiet'], { cwd, env });
    const readOnly = publicContract({
      resources: [
        {
          id: 'labels',
          fields: { id: { type: 'uuid', primary: true } },
          operations: { list: { ...operationRoute('labels', 'list'), policy: 'guest' } },
        },
      ],
    });
    await writeFile(join(cwd, 'lib.rs'), rustSdk(readOnly)['lib.rs']!);
    await run('cargo', ['check', '--quiet', '--lib'], { cwd, env });
  },
  180000,
);
