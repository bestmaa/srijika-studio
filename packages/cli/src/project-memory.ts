import { createHash, randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import {
  disclosurePolicy,
  SrijikaProjectFileSystem,
  type TaskDecision,
} from '@srijika/developer-engine';
import { withWriter } from './usage-store.js';

const dir = '.srijika-memory-v1';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const hash = /^[a-f0-9]{64}$/;
const secret =
  /\p{Cc}|(?:password|passphrase|api[-_ ]?key|authorization|cookie|token|secret|credential)\s*["']?\s*[:=]|\b(?:bearer|basic)\s+\S+|(?:sk-|gh[pousr]_|github_pat_|npm_|AKIA)[a-z0-9_-]{12,}|-----BEGIN .*KEY|:\/\/[^/\s]+@/iu;

function ensurePrivate(s: Stats) {
  if (process.platform !== 'win32' && (s.uid !== process.getuid?.() || s.mode & 0o077))
    throw new Error('Use a private decision directory and file.');
  if (!s.isDirectory() && (!s.isFile() || s.nlink !== 1))
    throw new Error('Expected a private regular decision file.');
}

async function storage(root: string, create = false) {
  const base = process.env['XDG_STATE_HOME'] || homedir();
  if (!isAbsolute(base)) throw new Error('Use an absolute local state directory.');
  const project = await SrijikaProjectFileSystem.open(root);
  const fs = await SrijikaProjectFileSystem.open(base).catch((error: unknown) => {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    if (create)
      throw new Error(
        'Create the local state directory specified by XDG_STATE_HOME before saving decisions.',
        {
          cause: error,
        },
      );
  });
  if (!fs) return;
  const inside = relative(project.root, fs.resolve(dir));
  if (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep))
    throw new Error('Choose a local state directory outside this project.');
  const projectDir = dir + '/' + sha(project.root);
  for (const directory of [dir, projectDir]) {
    if (create) {
      try {
        await mkdir(fs.resolve(directory), { mode: 0o700 });
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      }
    }
    try {
      ensurePrivate(await fs.inspectDirectory(directory));
    } catch (error) {
      if (!create && error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
      throw error;
    }
  }
  return SrijikaProjectFileSystem.open(fs.resolve(projectDir));
}

function validate(value: unknown): TaskDecision {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const { id, selector, revision, note } = value as Partial<TaskDecision>;
    if (
      typeof revision === 'string' &&
      hash.test(revision) &&
      typeof selector === 'string' &&
      selector.length &&
      selector.length <= 1024 &&
      typeof note === 'string' &&
      note.trim() &&
      note.length <= 500 &&
      !secret.test(note) &&
      !secret.test(selector) &&
      id === sha(JSON.stringify([selector, revision, note]))
    )
      return { id, selector, revision, note };
  }
  throw new Error(
    'Use one decision of at most 500 characters without credentials or control characters.',
  );
}

async function ids(fs: SrijikaProjectFileSystem) {
  return (await fs.readDirectory('.', { maximumEntries: 256 }))
    .map(({ name }) => name)
    .filter((n) => /^[a-f0-9]{64}\.json$/.test(n))
    .sort();
}

export async function listDecisions(root: string) {
  const policy = await disclosurePolicy(root);
  const fs = await storage(root);
  if (!fs) return [];
  return withWriter(
    fs.resolve('decisions'),
    async () => {
      const rows: TaskDecision[] = [];
      for (const name of await ids(fs)) {
        ensurePrivate(await fs.inspectRegularFile(name));
        const row = validate(JSON.parse((await fs.readText(name, 12288)).source));
        if (row.id + '.json' !== name) throw new Error('Mismatched project decision.');
        rows.push(
          policy.allowsText(row.selector) && policy.allowsText(row.note)
            ? row
            : { ...row, selector: '[withheld]', note: '[withheld]' },
        );
      }
      return rows;
    },
    'Decision storage',
  );
}

export async function saveDecision(root: string, row: Omit<TaskDecision, 'id'>) {
  const policy = await disclosurePolicy(root);
  if (!policy.allowsText(row.selector) || !policy.allowsText(row.note))
    throw new Error(
      'Decision withheld. Avoid excluded paths, credentials and embedded instructions.',
    );
  const id = sha(JSON.stringify([row.selector, row.revision, row.note]));
  const body = JSON.stringify(validate({ ...row, id }));
  const fs = await storage(root, true);
  if (!fs) throw new Error('Decision storage unavailable.');
  const name = id + '.json';
  await withWriter(
    fs.resolve('decisions'),
    async () => {
      const names = await ids(fs);
      if (names.includes(name)) {
        ensurePrivate(await fs.inspectRegularFile(name));
        if ((await fs.readText(name, 12288)).source !== body)
          throw new Error('Mismatched project decision.');
        return;
      }
      if (names.length >= 32) throw new Error('Forget an older decision before adding more.');
      const temp = fs.resolve(randomUUID() + '.tmp');
      const handle = await open(temp, 'wx', 0o600);
      try {
        try {
          await handle.writeFile(body);
        } finally {
          await handle.close();
        }
        await fs.inspectDirectory('.');
        await rename(temp, fs.resolve(name));
      } catch (error) {
        await unlink(temp).catch(() => undefined);
        throw error;
      }
    },
    'Decision storage',
  );
  return id;
}

export async function forgetDecision(root: string, id: string) {
  if (!hash.test(id)) throw new Error('Use the full decision ID from memory list.');
  const fs = await storage(root);
  const name = id + '.json';
  if (!fs) throw new Error('Unknown project decision.');
  await withWriter(
    fs.resolve('decisions'),
    async () => {
      if (!(await fs.isRegularFile(name))) throw new Error('Unknown project decision.');
      ensurePrivate(await fs.inspectRegularFile(name));
      await unlink(fs.resolve(name));
    },
    'Decision storage',
  );
}
