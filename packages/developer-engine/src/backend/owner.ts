import { randomBytes, randomUUID, scrypt } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { promisify } from 'node:util';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { inspectBackend } from './compiler.js';
import { openBackendDatabase, type SqlConnection } from './database.js';
import { backendTable } from './execute.js';

type Operation = 'create' | 'recover';
const derive = promisify(scrypt);

async function update(db: SqlConnection, operation: Operation, username: string, verifier: string) {
  if (db.dialect !== 'sqlite')
    await db.query("SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))");
  const accounts = backendTable(db, 'accounts');
  const sql =
    operation === 'create'
      ? 'INSERT INTO ' +
        accounts +
        ' (username,verifier,active,owner) ' +
        'SELECT $1,$2,1,1 WHERE NOT EXISTS (SELECT 1 FROM ' +
        accounts +
        ') RETURNING id'
      : 'UPDATE ' +
        accounts +
        ' SET verifier=$2 WHERE username=$1 AND active=1 AND owner=1 RETURNING id';
  const account = (await db.query<{ id: string }>(sql, [username, verifier])).rows[0];
  if (!account) return false;
  if (operation === 'create')
    await db.query(
      'INSERT INTO ' +
        backendTable(db, 'departments') +
        ' (name) VALUES ($1) ON CONFLICT (name) DO NOTHING',
      ['global'],
    );
  else
    await db.query('DELETE FROM ' + backendTable(db, 'sessions') + ' WHERE account=$1', [
      account.id,
    ]);
  await db.query(
    'INSERT INTO ' +
      backendTable(db, 'activity') +
      ' (actor,event,subject,created,correlation) VALUES ($1,$2,$3,$4,$5)',
    ['operator', 'owner.' + operation, account.id, new Date().toISOString(), randomUUID()],
  );
  return true;
}

async function clearSetupCode(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const path = '.srijika/owner-setup.txt';
  if (!(await fs.isRegularFile(path))) return;
  const code = await fs.readText(path, 49);
  if (/^[a-f0-9]{48}\n$/u.test(code.source)) await unlink(fs.resolve(path));
}

export async function setBackendOwner(
  root: string,
  operation: Operation,
  name: string,
  password: string,
) {
  const username = name.toLowerCase();
  if (!['create', 'recover'].includes(operation) || !/^[a-z][a-z0-9._-]{0,63}$/u.test(username))
    throw new Error('Expected owner create or recover and a valid username.');
  if (
    password.length < 12 ||
    password.length > 256 ||
    !password.trim() ||
    Array.from(password).some((c) => c.charCodeAt(0) < 32)
  )
    throw new Error('Use 12 to 256 characters without control characters.');
  const { model } = await inspectBackend(root);
  const field = (id: string, key: string) =>
    model?.resources.find((r) => r.id === id)?.fields[key]?.private;
  if (
    !field('accounts', 'verifier') ||
    !field('sessions', 'digest') ||
    !field('activity', 'event') ||
    !field('departments', 'name')
  )
    throw new Error('Use an API project with the built-in auth and audit modules.');
  const salt = randomBytes(24).toString('hex');
  const key = (await derive(password, salt, 64)) as Buffer;
  const db = await openBackendDatabase(root, 'runtime');
  let changed: boolean;
  try {
    await db.query(db.dialect === 'sqlite' ? 'BEGIN IMMEDIATE' : 'BEGIN');
    changed = await update(db, operation, username, salt + ':' + key.toString('hex'));
    await db.query(changed ? 'COMMIT' : 'ROLLBACK');
  } catch {
    await db.query('ROLLBACK').catch(() => undefined);
    throw new Error('Owner update failed. Check the database and applied migrations.');
  } finally {
    await db.close();
  }
  if (!changed)
    throw new Error(
      operation === 'create' ? 'An account already exists.' : 'Active owner not found.',
    );
  if (operation === 'create')
    await clearSetupCode(root).catch(() => {
      console.warn(
        'Owner created. Check permissions and remove the unused .srijika/owner-setup.txt file.',
      );
    });
}
