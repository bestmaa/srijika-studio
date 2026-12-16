import type * as NodeFS from 'node:fs/promises';
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { renderFiles } from '../src/backend/generation-plan.js';
import { writeGeneration } from '../src/backend/generation-write.js';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof NodeFS>();
  return { ...fs, rename: vi.fn(fs.rename), writeFile: vi.fn(fs.writeFile) };
});

const actual = await vi.importActual<typeof NodeFS>('node:fs/promises');
afterEach(() => vi.resetAllMocks());
const verify = () => Promise.resolve();

function files(content: string, id = 'sample') {
  return renderFiles(
    id,
    'typescript',
    'a'.repeat(64),
    { orders: { file: 'orders.ts', start: 0, end: 1, line: 1, column: 1 } },
    [{ path: 'nested/orders.ts', content, sources: ['orders'] }],
  ).files;
}

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-write-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const base = join(root, '.srijika/generated/backend');
  const output = join(base, 'sample');
  const lock = join(base, '.sample.lock');
  const pending = join(base, '.sample.pending');
  const previous = join(base, '.sample.previous');
  const apply = (content: string, check = verify) =>
    writeGeneration(root, 'sample', files(content), check);
  return { root, base, output, pending, previous, lock, apply };
}

const product = (folder: string) => join(folder, 'nested/orders.ts');

it('rejects invalid paths and missing manifests before creating storage', async () => {
  const { root } = await fixture();
  await expect(writeGeneration(root, '../elsewhere', files('ok'), verify)).rejects.toThrow(
    /generator/i,
  );
  await expect(
    writeGeneration(root, 'sample', files('ok').set('../owner.ts', 'x'), verify),
  ).rejects.toThrow(/path/i);
  await expect(writeGeneration(root, 'sample', new Map(), verify)).rejects.toThrow(/manifest/i);
  expect(await readdir(root)).toEqual([]);
});

it('stages all files before verifying and locks only the selected generator', async () => {
  const { root, base, output, pending, lock, apply } = await fixture();
  await mkdir(output, { recursive: true });
  await apply('first');
  await apply('second', async () => {
    expect(await readFile(lock, 'utf8')).toBe(String(process.pid) + '\n');
    expect(await readFile(product(output), 'utf8')).toBe('first');
    expect(await readFile(product(pending), 'utf8')).toBe('second');
    expect(await readFile(join(pending, 'manifest.json'), 'utf8')).toBe(
      files('second').get('manifest.json'),
    );
    await expect(apply('competing')).rejects.toThrow(/locked/i);
    await writeGeneration(root, 'other', files('independent', 'other'), verify);
  });
  expect(await readFile(product(output), 'utf8')).toBe('second');
  expect(await readFile(product(join(base, 'other')), 'utf8')).toBe('independent');
  expect((await readdir(base)).sort()).toEqual(['other', 'sample']);
});

it('removes its partial stage on a failed write and aborts without renaming on a failed review', async () => {
  const { base, output, apply } = await fixture();
  await apply('first');
  vi.mocked(rename).mockClear();
  vi.mocked(writeFile)
    .mockImplementationOnce(actual.writeFile)
    .mockRejectedValueOnce(new Error('full disk'));
  await expect(apply('second')).rejects.toThrow('full disk');
  await expect(apply('second', () => Promise.reject(new Error('stale plan')))).rejects.toThrow(
    'stale plan',
  );
  expect(rename).not.toHaveBeenCalled();
  expect(await readFile(product(output), 'utf8')).toBe('first');
  expect(await readdir(base)).toEqual(['sample']);
});

it.each(['before backup', 'after backup', 'before promotion', 'after promotion'])(
  'restores the previous output when rename fails %s',
  async (where) => {
    const { base, output, pending, apply } = await fixture();
    await apply('first');
    vi.mocked(rename).mockImplementation(async (from, to) => {
      const interrupted =
        String(from) === (where.endsWith('backup') ? output : pending) &&
        (String(to) === output || String(to).endsWith('.previous'));
      if (interrupted && where.startsWith('before')) throw new Error('interrupted');
      await actual.rename(from, to);
      if (interrupted) throw new Error('interrupted');
    });
    await expect(apply('second')).rejects.toThrow('interrupted');
    expect(await readFile(product(output), 'utf8')).toBe('first');
    expect(await readdir(base)).toEqual(['sample']);
    vi.mocked(rename).mockReset();
    await apply('retry');
    expect(await readFile(product(output), 'utf8')).toBe('retry');
  },
);

it('retains a recoverable backup and refuses further writes when rollback also fails', async () => {
  const { base, previous, output, apply } = await fixture();
  await apply('first');
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (String(to) === output) throw new Error('interrupted');
    await actual.rename(from, to);
  });
  await expect(apply('second')).rejects.toThrow(/rollback.*\.previous/i);
  expect(await readdir(base)).toEqual(['.sample.previous']);
  await expect(apply('retry')).rejects.toThrow(/recover/i);
  expect(await readFile(product(previous), 'utf8')).toBe('first');
});

it('refuses a pre-existing lock and never discards an unclaimed pending tree', async () => {
  const { base, lock, pending, apply } = await fixture();
  await mkdir(pending, { recursive: true });
  const note = join(pending, 'recover.txt');
  await writeFile(note, 'saved');
  await writeFile(lock, 'someone else');
  await expect(apply('second')).rejects.toThrow(/locked/i);
  expect(await readFile(lock, 'utf8')).toBe('someone else');
  await rm(lock);
  await expect(apply('second')).rejects.toThrow(/recover/i);
  expect(await readFile(note, 'utf8')).toBe('saved');
  expect(await readdir(base)).toEqual(['.sample.pending']);
});

it.each(['nested/orders.ts', 'private.txt'])(
  'preserves a late edit to %s during the swap',
  async (file) => {
    const { base, previous, output, apply } = await fixture();
    await apply('first');
    vi.mocked(rename).mockImplementation(async (from, to) => {
      await actual.rename(from, to);
      if (String(to) === previous) await writeFile(join(previous, file), 'local');
    });
    await expect(apply('second')).rejects.toThrow(/conflict/i);
    expect(await readFile(join(output, file), 'utf8')).toBe('local');
    expect(await readdir(base)).toEqual(['sample']);
  },
);

it('does not overwrite a directory that appeared during first generation', async () => {
  const { output, apply } = await fixture();
  const note = join(output, 'note.txt');
  await expect(
    apply('first', async () => {
      await mkdir(output);
      await writeFile(note, 'local');
    }),
  ).rejects.toThrow(/conflict/i);
  expect(await readFile(note, 'utf8')).toBe('local');
});

it('rejects a symbolic parent before writing to the linked directory', async () => {
  const { root, apply } = await fixture();
  const elsewhere = join(root, 'elsewhere');
  await mkdir(elsewhere);
  await symlink(elsewhere, join(root, '.srijika'), 'junction');
  await expect(apply('first')).rejects.toThrow(/link/i);
  expect(await readdir(elsewhere)).toEqual([]);
});

it.each(['hard link', 'byte order mark'])(
  'refuses a %s introduced in the staged tree',
  async (kind) => {
    const { root, output, pending, apply } = await fixture();
    await apply('first');
    const other = join(root, 'linked.ts');
    await expect(
      apply('second', async () => {
        if (kind === 'hard link') await link(product(pending), other);
        else await writeFile(product(pending), '\uFEFFsecond');
      }),
    ).rejects.toThrow(/linked|byte order mark/i);
    expect(await readFile(product(output), 'utf8')).toBe('first');
    if (kind === 'hard link') expect(await readFile(other, 'utf8')).toBe('second');
  },
);

it('stops when the lock is replaced and preserves the replacement', async () => {
  const { lock, output, apply } = await fixture();
  await apply('first');
  await expect(
    apply('second', async () => {
      await actual.rename(lock, lock + '.old');
      await writeFile(lock, 'replacement');
    }),
  ).rejects.toThrow(/lock was replaced/i);
  expect(await readFile(lock, 'utf8')).toBe('replacement');
  expect(await readFile(product(output), 'utf8')).toBe('first');
});

it('preserves an unowned file that appears while staging fails', async () => {
  const { pending, output, apply } = await fixture();
  await apply('first');
  const note = join(pending, 'notes.txt');
  vi.mocked(writeFile)
    .mockImplementationOnce(actual.writeFile)
    .mockImplementationOnce(async () => {
      await actual.writeFile(note, 'local');
      throw new Error('interrupted');
    });
  await expect(apply('second')).rejects.toThrow('interrupted');
  expect(await readFile(product(output), 'utf8')).toBe('first');
  expect(await readdir(pending)).toEqual(['notes.txt']);
  expect(await readFile(note, 'utf8')).toBe('local');
});
