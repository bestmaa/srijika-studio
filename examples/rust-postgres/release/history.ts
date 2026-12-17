import { createHash } from 'node:crypto';
import { constants, lstat, open, opendir, realpath } from 'node:fs/promises';
import { join } from 'node:path';

const limit = 1024 * 1024;
const pairBytes = JSON.stringify(['000001', '0'.repeat(64)]).length + 1;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const input = Buffer.alloc(2 * limit + 1);

class InvalidHistory extends Error {}

async function source(file: string) {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const handle = await open(file, flags);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > 2 * limit)
      throw new InvalidHistory('Expected regular migration files up to 2 MiB.');
    let size = 0;
    while (size < input.length) {
      const { bytesRead } = await handle.read(input, size, input.length - size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    const after = await handle.stat();
    if (size !== before.size || size !== after.size || before.ctimeMs !== after.ctimeMs)
      throw new InvalidHistory('Migration changed while reading.');
    return utf8.decode(input.subarray(0, size));
  } finally {
    await handle.close();
  }
}

async function history(api: string) {
  const migrations = join(await realpath(api), 'migrations');
  const root = join(migrations, 'srijika');
  if (!(await lstat(migrations)).isDirectory() || !(await lstat(root)).isDirectory())
    throw new InvalidHistory('Expected a migrations/srijika directory.');
  const ids: string[] = [];
  for await (const entry of await opendir(root)) {
    if (!entry.isDirectory() || !/^\d{6}$/u.test(entry.name))
      throw new InvalidHistory('Expected six-digit migration directories only.');
    ids.push(entry.name);
    if (ids.length * pairBytes + 2 > limit) throw new InvalidHistory('History exceeds 1 MiB.');
  }
  if (!ids.length) throw new InvalidHistory('Expected at least one migration.');
  const rows: [string, string][] = [];
  for (const id of ids.sort()) {
    if (Number(id) !== rows.length + 1)
      throw new InvalidHistory('Expected consecutive migrations starting at 000001.');
    const schema = await source(join(root, id, 'schema.json'));
    JSON.parse(schema);
    const sql = await source(join(root, id, 'up.sql'));
    const checksum = createHash('sha256').update(schema).update('\0').update(sql).digest('hex');
    rows.push([id, checksum]);
  }
  return JSON.stringify(rows) + '\n';
}

try {
  const api = process.argv[2];
  if (!api || process.argv.length !== 3)
    throw new InvalidHistory('Usage: history.ts <api-directory>');
  process.stdout.write(await history(api));
} catch (error) {
  console.error(
    error instanceof InvalidHistory ? error.message : 'Check the approved migration files.',
  );
  process.exitCode = 1;
}
