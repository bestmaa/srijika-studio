import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, readFile, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { exportBackend } from '../src/backend/export.js';
import { generatePythonOrders } from './python-orders.js';

const runtime = process.env['SRIJIKA_TEST_PYTHON'];
const python = runtime === '1' ? 'python3' : runtime;
const dependencies = process.env['SRIJIKA_TEST_FASTAPI'];
const guide = fileURLToPath(new URL('../../../examples/python-fastapi', import.meta.url));
const test = fileURLToPath(new URL('./python-fastapi-contract.py', import.meta.url));

async function build() {
  const { root, output } = await generatePythonOrders();
  const files = await exportBackend(root, undefined, { target: 'python' });
  const schema = join(root, files.directory, 'openapi.json');
  return { root, output, source: join(root, 'src'), schema, revision: files.revision };
}

it('generates the plain service without optional dependencies and pins the public export', async () => {
  const { output, schema } = await build();
  const [manifest, entry, document] = await Promise.all([
    readFile(join(output, 'pyproject.toml'), 'utf8'),
    readFile(join(output, 'srijika_service', '__init__.py'), 'utf8'),
    readFile(schema),
  ]);
  expect(manifest).toMatch(/^dependencies\s*=\s*\[\]/mu);
  expect(entry).not.toMatch(/fastapi|pydantic|uvicorn|starlette/iu);
  const digest = createHash('sha256').update(document).digest('hex');
  expect(entry).toContain(digest);
  expect(document.toString()).not.toContain('internal_note');
});

async function run(project: Awaited<ReturnType<typeof build>>, starter?: string) {
  const { root, output, source, schema } = project;
  const args = ['-I', '-S', '-B', test, output, source, schema];
  if (starter) args.push(starter, dependencies!);
  const { stdout } = await promisify(execFile)(python!, args, { cwd: root, timeout: 18000 });
  return stdout.trim();
}

it.runIf(!!python)(
  'runs plain Orders with no framework or validation library available',
  async () => {
    const plain = await build();
    expect(await run(plain)).toContain('"status": 201');
  },
  25000,
);

it.runIf(!!python && !!dependencies)(
  'adds and removes FastAPI with identical operations, validation, permissions and OpenAPI',
  async () => {
    if (!isAbsolute(dependencies!)) throw new Error('Use an absolute SRIJIKA_TEST_FASTAPI path.');
    const plain = await build();
    const selected = await build();
    expect(selected.revision).toBe(plain.revision);
    const host = join(selected.root, 'host');
    await cp(guide, host, { recursive: true });
    await copyFile(selected.schema, join(host, 'openapi.json'));
    const reference = await run(plain);
    expect(await run(selected, host)).toBe(reference);
    await rm(host, { recursive: true });
    expect(await run(selected)).toBe(reference);
  },
  65000,
);
