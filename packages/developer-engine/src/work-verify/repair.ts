import { posix } from 'node:path';
import ts from 'typescript';
import { projectIdentity } from '../artifact-store.js';
import { digest, readCurrent } from '../backend/modules/files.js';
import { replaceRecoveryFile } from '../backend/modules/recovery-files.js';
import { inspectBrowser, profile } from '../browser/check.js';
import { disclosurePolicy } from '../disclosure.js';
import { SrijikaProjectFileSystem as FS } from '../project-filesystem.js';
import { verifyProductWork } from './checks.js';
import type { ProductRepair, ProductWorkProof } from './types.js';

const owner =
  /^public\/src\/(?:main|(?:features|shared)\/[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*)\.m?js$/u;

async function candidate(root: string, proof: ProductWorkProof) {
  if (proof.ok || proof.checks.some((check) => !check.ok && check.name !== 'browser')) return;
  const fs = await FS.open(root);
  const identity = await projectIdentity(fs);
  const config = await profile(fs);
  const result = await inspectBrowser(fs, config);
  const [issue] = result.diagnostics;
  if (
    result.diagnostics.length !== 1 ||
    !issue ||
    !owner.test(issue.file) ||
    !issue.message.startsWith('Missing module ')
  )
    return;
  const { file, line } = issue;
  const policy = await disclosurePolicy(root);
  if (!policy.allowsPath(file)) return;
  const stat = await fs.inspectRegularFile(file);
  if (stat.nlink !== 1 || (stat.mode & 0o7000) !== 0) return;
  const before = await readCurrent(fs, file);
  if (!before || Buffer.byteLength(before) > 256 * 1024) return;
  const tree = ts.createSourceFile(file, before, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  for (const statement of tree.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
    const spec = statement.moduleSpecifier;
    if (
      !spec ||
      !ts.isStringLiteral(spec) ||
      !/^\.\/(?:[a-z][a-z0-9-]*\/)*[a-z][a-z0-9-]*$/.test(spec.text)
    )
      continue;
    if (
      spec.getText(tree).slice(1, -1) !== spec.text ||
      tree.getLineAndCharacterOfPosition(spec.getStart(tree)).line + 1 !== line
    )
      continue;
    const stem = posix.join(posix.dirname(file), spec.text);
    if (issue.message !== 'Missing module ' + stem) continue;
    const alternatives = [];
    for (const extension of ['.js', '.mjs'])
      if (await fs.isRegularFile(stem + extension)) alternatives.push(extension);
    if (alternatives.length !== 1) return;
    const extension = alternatives[0]!;
    const target = stem + extension;
    if (
      !owner.test(target) ||
      !policy.allowsPath(target) ||
      (await fs.inspectRegularFile(target)).nlink !== 1
    )
      return;
    const at = spec.getEnd() - 1;
    const after = before.slice(0, at) + extension + before.slice(at);
    const oldLine = before.split(/\r?\n/)[line - 1],
      newLine = after.split(/\r?\n/)[line - 1];
    if (
      !oldLine ||
      !newLine ||
      oldLine.trim() !== statement.getText(tree) ||
      newLine.length > 200 ||
      !policy.allowsExcerpt(file, oldLine) ||
      !policy.allowsExcerpt(file, newLine)
    )
      return;
    const preview = await inspectBrowser(fs, config, { preview: new Map([[file, after]]) });
    if (preview.diagnostics.length) return;
    const diff = [
      '--- a/' + file,
      '+++ b/' + file,
      '@@ -' + line + ' +' + line + ' @@',
      '-' + oldLine,
      '+' + newLine,
      '',
    ].join('\n');
    const current = digest(before);
    const rules = await readCurrent(fs, 'srijika.rules.json');
    const planId = digest(
      JSON.stringify([
        identity,
        stat.ino,
        stat.mode,
        file,
        current,
        result.revision,
        preview.revision,
        policy.revision,
        rules,
        diff,
      ]),
    );
    return { fs, identity, file, before, after, current, mode: stat.mode & 0o777, planId, diff };
  }
}

export async function previewProductRepair(root: string): Promise<ProductRepair> {
  const proof = await verifyProductWork(root);
  const plan = await candidate(root, proof).catch(() => undefined);
  if (!plan)
    return {
      proof,
      planId: null,
      files: [],
      diff: '',
      reason: proof.ok
        ? 'Checks already pass.'
        : 'No safe single-import repair. Review the diagnostics manually.',
    };
  return {
    proof,
    planId: plan.planId,
    files: [plan.file],
    diff: plan.diff,
    reason: 'Restore the unique local module extension and repeat full static checks.',
  };
}

export async function applyProductRepair(root: string, id: string): Promise<ProductWorkProof> {
  const plan = await candidate(root, await verifyProductWork(root)).catch(() => undefined);
  if (!plan || plan.planId !== id || (await projectIdentity(plan.fs)) !== plan.identity)
    throw new Error('Stale or unsafe repair. Preview the current project again.');
  const { fs, file, before, after, current, mode } = plan;
  await replaceRecoveryFile(fs, file, current, after, mode, id);
  const proof = await verifyProductWork(root);
  if (!proof.ok) {
    if ((await projectIdentity(fs)) !== plan.identity)
      throw new Error('Checkout changed during verification.');
    await replaceRecoveryFile(fs, file, digest(after), before, mode, id);
    proof.reason = 'Verification failed. The reviewed import was restored.';
  }
  return proof;
}
