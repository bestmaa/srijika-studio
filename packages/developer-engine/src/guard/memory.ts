import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import { missing, prepareDirectory, projectIdentity } from '../artifact-store.js';
import { digest } from '../backend/impact.js';
import { disclosurePolicy } from '../disclosure.js';
import { SrijikaProjectFileSystem as FS } from '../project-filesystem.js';
import { readBatches } from '../source-batches.js';
import { guardRevision } from './memory-revision.js';

export { guardRevision, guardRevisionExcludesPath } from './memory-revision.js';

export interface GuardEvidence {
  revision: string;
  policyId: string;
  architecture: boolean;
  tests: 'passed' | 'failed' | 'missing' | 'not-required';
  count: number;
  scope: 'full' | 'affected';
}

interface StoredEvidence {
  version?: unknown;
  checkout?: unknown;
  evidence?: unknown;
}

const stateName = '.srijika-guard-v1';
const evidenceName = 'evidence.json';
const decisionPattern = /^decision-[0-9a-f]{64}\.txt$/u;
const maxDecisionBytes = 512;

function checkPrivate(stat: { uid: number; mode: number }) {
  if (
    process.platform !== 'win32' &&
    (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
  )
    throw new Error('Use Guard state with private permissions.');
}

async function memoryDirectory(root: string, create: boolean) {
  const project = await FS.open(root);
  const checkout = await projectIdentity(project);
  const home = process.env['XDG_STATE_HOME'] || homedir();
  if (!isAbsolute(home)) throw new Error('Choose an absolute Guard state directory.');
  const scope = stateName + '/' + checkout;
  try {
    const parent = await FS.open(home);
    const inside = relative(project.root, parent.resolve(stateName));
    if (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep))
      throw new Error('Keep Guard state outside the checkout.');
    for (const path of [stateName, scope]) {
      const stat = await (create ? prepareDirectory(parent, path) : parent.inspectDirectory(path));
      checkPrivate(stat);
    }
    return { checkout, directory: await FS.open(parent.resolve(scope)) };
  } catch (error) {
    if (!create && missing(error)) return null;
    throw error;
  }
}

async function privateFile(directory: FS, name: string) {
  try {
    const stat = await directory.inspectRegularFile(name);
    checkPrivate(stat);
    if (stat.nlink !== 1) throw new Error('Guard state must use unlinked files.');
    return stat;
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

async function writeRecord(directory: FS, name: string, content: string) {
  const temp = directory.resolve(randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    checkPrivate(await directory.inspectDirectory('.'));
    await privateFile(directory, name);
    await rename(temp, directory.resolve(name));
  } finally {
    await unlink(temp).catch(() => undefined);
  }
}

const noteCharacters = /[<>{}\x60\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u;
const credential =
  /[A-Za-z0-9+/=_-]{40,}|\b(?:password|passphrase|api[-_ ]?key|authorization|cookie|token|secret|credential)\s*["']?\s*[:=]|\b(?:bearer|basic)\s+\S+|:\/\/[^/\s]+@/iu;
const logPrefix =
  /^(?:\[?\d{4}-\d\d-\d\d[T ]\d\d:\d\d|\[?(?:trace|debug|info|warn(?:ing)?|error|fatal)[:\]]|(?:TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\s|npm (?:ERR|WARN)!|Traceback\b|at\s+\S+\s+\([^)]*:\d+:\d+\))/u;
const sourcePrefix =
  /^(?:export\s+|import\s+(?:['"]|.+\s+from\s+['"])|(?:const|let|var)\s+[^\s=;]+\s*[=;]|function\s+[^\s(]+\s*\()/u;
const validDecision = (text: string) =>
  !!text &&
  text === text.trim() &&
  Buffer.byteLength(text) <= maxDecisionBytes &&
  !noteCharacters.test(text) &&
  !credential.test(text) &&
  !logPrefix.test(text) &&
  !sourcePrefix.test(text);
const hash = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
const decisionName = (text: string) => 'decision-' + digest(text) + '.txt';

function validEvidence(value: unknown): value is GuardEvidence {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 6) return false;
  const row = value as Partial<GuardEvidence>;
  return (
    hash(row.revision) &&
    hash(row.policyId) &&
    typeof row.architecture === 'boolean' &&
    (row.tests === 'passed' ||
      row.tests === 'failed' ||
      row.tests === 'missing' ||
      row.tests === 'not-required') &&
    typeof row.count === 'number' &&
    Number.isSafeInteger(row.count) &&
    row.count >= 0 &&
    (row.scope === 'full' || row.scope === 'affected')
  );
}

export async function rememberGuardDecision(root: string, text: string): Promise<void> {
  const decision = text.trim();
  if (!validDecision(decision) || !(await disclosurePolicy(root)).allowsText(decision))
    throw new Error('Use a short Guard decision without credentials, source excerpts, or logs.');
  const store = (await memoryDirectory(root, true))!;
  await writeRecord(store.directory, decisionName(decision), decision);
}

export async function readGuardMemory(
  root: string,
): Promise<{ decisions: string[]; evidence: GuardEvidence | null; stale: boolean }> {
  const store = await memoryDirectory(root, false);
  const decisions: string[] = [];
  if (!store) return { decisions, evidence: null, stale: false };

  const { directory, checkout } = store;
  const notes = (await directory.readDirectory('.', { maximumEntries: 4096 }))
    .map((entry) => entry.name)
    .filter((name) => decisionPattern.test(name));
  for await (const note of readBatches(notes, async (name) => {
    await privateFile(directory, name);
    const { source } = await directory.readText(name, maxDecisionBytes);
    if (!validDecision(source) || decisionName(source) !== name)
      throw new Error('Invalid local Guard decision.');
    return source;
  })) {
    decisions.push(note);
  }
  decisions.sort();
  const evidenceFile = await privateFile(directory, evidenceName);
  if (!evidenceFile) return { decisions, evidence: null, stale: false };
  if (evidenceFile.size > 2048) return { decisions, evidence: null, stale: true };

  const { source } = await directory.readText(evidenceName, 2048);
  let record: StoredEvidence | null = null;
  try {
    record = JSON.parse(source) as StoredEvidence | null;
  } catch {
    // A damaged record does not establish verification.
  }
  if (
    record?.version !== 1 ||
    record.checkout !== checkout ||
    !validEvidence(record.evidence) ||
    record.evidence.revision !== (await guardRevision(root).catch(() => null))
  )
    return { decisions, evidence: null, stale: true };
  return { decisions, evidence: record.evidence, stale: false };
}

export async function saveGuardEvidence(root: string, evidence: GuardEvidence): Promise<void> {
  const { revision, policyId, architecture, tests, count, scope } = evidence;
  const approved = { revision, policyId, architecture, tests, count, scope };
  if (!validEvidence(approved)) throw new Error('Invalid Guard evidence.');
  const { checkout, directory } = (await memoryDirectory(root, true))!;
  await writeRecord(
    directory,
    evidenceName,
    JSON.stringify({ version: 1, checkout, evidence: approved }),
  );
}
