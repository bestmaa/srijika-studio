import { posix } from 'node:path';
import type { SrijikaProjectFileSystem } from '../../../../project-filesystem.js';
import { digest } from '../../files.js';
import { parseReceipt, serialize, type Receipt } from './format.js';

export const recordName = (name: string) => digest(name) + '.json';

export async function readReceipt(
  fs: SrijikaProjectFileSystem,
  directory: string,
  name: string,
  budget: number,
) {
  const path = directory + '/' + name;
  if (budget < 1 || (await fs.inspectRegularFile(path)).nlink !== 1)
    throw new Error('Invalid portable receipt.');
  const { data } = await fs.readBytes(path, Math.min(budget, 1024 * 1024));
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  const receipt = parseReceipt(JSON.parse(source));
  if (recordName(receipt.manifest.name) !== name || JSON.stringify(receipt) + '\n' !== source)
    throw new Error('Invalid portable receipt.');
  return { data: receipt, bytes: data.length };
}

// Check every existing ancestor, including case aliases on case-sensitive volumes.
export async function present(fs: SrijikaProjectFileSystem, path: string) {
  let parent = '';
  for (const part of path.split('/')) {
    const entries = await fs.readDirectory(parent);
    const matches = entries.filter((entry) => entry.name.toLowerCase() === part.toLowerCase());
    if (!matches.length) return false;
    if (matches.length !== 1 || matches[0]!.name !== part)
      throw new Error('A destination path conflicts with the spelling of an existing entry.');
    parent = posix.join(parent, part);
  }
  return true;
}

export async function installed(
  fs: SrijikaProjectFileSystem,
  directory: string,
  feature: string,
  reviewName?: string,
) {
  const result: Receipt[] = [];
  const entries = (await present(fs, directory))
    ? await fs.readDirectory(directory, { maximumEntries: 128 })
    : [];
  let budget = 32 * 1024 * 1024,
    count = 0;
  let reviewedFiles = 0,
    reviewedBytes = 0,
    reviewEdited = false;
  async function read(path: string) {
    if (++count > 4096 || (await fs.inspectRegularFile(path)).nlink !== 1)
      throw new Error('Invalid receipt or source.');
    const { data } = await fs.readBytes(path, Math.min(Math.max(1, budget), 1024 * 1024));
    budget -= data.length;
    if (budget < 0) throw new Error('Installed portable sources exceed the review limit.');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const priorBudget = budget,
      priorCount = count;
    if (++count > 4096) throw new Error('Too many installed portable files.');
    const { data: receipt, bytes } = await readReceipt(fs, directory, entry.name, budget);
    budget -= bytes;
    const { integrity, ...value } = receipt;
    if (posix.dirname(feature) !== posix.dirname(value.feature))
      throw new Error('Invalid portable receipt.');
    const reviewing = receipt.manifest.name === reviewName;
    const contents: string[] = [];
    for (const file of value.manifest.files) {
      if (reviewing && !(await fs.isRegularFile(file.path))) {
        reviewEdited = true;
        continue;
      }
      const text = await read(file.path);
      if (digest(text) !== file.sha256) {
        if (!reviewing)
          throw new Error('Installed source changed. Review local edits before installing.');
        reviewEdited = true;
      }
      contents.push(text);
    }
    if ((!reviewing || !reviewEdited) && serialize(value, contents).receipt.integrity !== integrity)
      throw new Error('The installed module does not match its receipt.');
    if (reviewing) {
      // Charge the old and proposed catalogs separately against the same limit.
      reviewedBytes = priorBudget - budget;
      reviewedFiles = count - priorCount;
    }
    result.push(receipt);
  }
  return {
    prior: result,
    budget: budget + reviewedBytes,
    count: count - reviewedFiles,
    reviewEdited,
  };
}
