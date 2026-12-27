import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import ts from 'typescript';

const checkout = resolve(import.meta.dirname, '..');
const root = process.argv[2] ? resolve(process.argv[2]) : checkout;
const guide = await readFile(join(checkout, '../../docs/BACKEND_DATA_ACCESS.md'), 'utf8');
const snippets = [...guide.matchAll(/^```ts\n([\s\S]*?)^```$/gmu)];
assert.ok(snippets.length >= 7);
const work = await mkdtemp(join(root, '.data-check-'));
try {
  const paths = await Promise.all(
    snippets.map(async ([, text], index) => {
      const file = join(work, 'read-' + index + '.mts');
      await writeFile(file, text!);
      return file;
    }),
  );
  const program = ts.createProgram(paths, {
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.NodeNext,
    strict: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    noEmit: true,
    types: ['node'],
    typeRoots: [join(root, 'node_modules/@types')],
  });
  const errors = ts.getPreEmitDiagnostics(program);
  assert.equal(
    errors.length,
    0,
    ts.formatDiagnostics(errors, {
      getCurrentDirectory: () => work,
      getCanonicalFileName: (name) => name,
      getNewLine: () => '\n',
    }),
  );
  for (const file of paths)
    execFileSync(process.execPath, ['--experimental-strip-types', file], {
      cwd: work,
      timeout: 10000,
    });
  console.log('Verified %d typed data access examples against the selected package.', paths.length);
} finally {
  await rm(work, { recursive: true, force: true });
}
