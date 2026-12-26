import { checkedJson, checkKeys, object, revision, slug } from '../../../extension-validation.js';
import { SrijikaProjectFileSystem } from '../../../project-filesystem.js';
import { readArchive } from './archive/pack.js';
import { fileKind } from './feature/files.js';

export async function inspectPublisherPackage(root: string, source: string, evidence: unknown) {
  const { sha256, receipt } = await readArchive(await SrijikaProjectFileSystem.open(root), source);
  const { name, version, targets, files } = receipt.manifest;
  const record = object(checkedJson(evidence, 65536));
  checkKeys(record, ['schemaVersion', 'publisher', 'license', 'sha256', 'state', 'tests']);
  const publisher = record['publisher'];
  const license = record['license'];
  const tests = record['tests'];
  const fail = (error: string) => ({ ok: false, error, sha256, name, version });
  if (
    record['schemaVersion'] !== 1 ||
    typeof publisher !== 'string' ||
    !slug(publisher) ||
    !name.startsWith('@' + publisher + '/')
  )
    return fail('The publisher must match the scoped module name.');
  if (record['sha256'] !== sha256) return fail('The evidence covers a different archive.');
  if (record['state'] === 'withdrawn') return fail('The publisher has withdrawn this release.');
  if (record['state'] !== 'active') return fail('Expected an active release.');
  if (
    typeof license !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.+-]{0,95}$/.test(license) ||
    !receipt.notices.some((n) =>
      n.split(/\r?\n/).some((line) => line.trim() === 'SPDX-License-Identifier: ' + license),
    )
  )
    return fail('Include a matching license identifier in the notices.');
  if (!Array.isArray(tests) || tests.length !== targets.length)
    return fail('Supply one passing test record per declared target.');
  const remaining = new Map(targets.map((t) => [String(t.target), t.requires.map(String)]));
  for (const input of tests) {
    const test = object(input);
    checkKeys(test, ['target', 'path', 'sha256', 'passed', 'bindings']);
    const target = test['target'];
    if (typeof target !== 'string' || !remaining.has(target))
      return fail('Unsupported or repeated target.');
    const bindings = test['bindings'];
    const required = remaining.get(target)!;
    if (
      !Array.isArray(bindings) ||
      new Set(bindings).size !== bindings.length ||
      bindings.some((b: unknown) => typeof b !== 'string' || !required.includes(b)) ||
      required.some((b) => !bindings.includes(b))
    )
      return fail('Test bindings must match the declared capabilities.');
    const file = files.find((f) => f.path === test['path']);
    if (
      test['passed'] !== true ||
      !file ||
      fileKind(file.path) !== 'test' ||
      !revision(test['sha256']) ||
      file.sha256 !== test['sha256']
    )
      return fail('Supply a passing result tied to a packaged test checksum.');
    remaining.delete(target);
  }
  return {
    ok: true,
    name,
    version,
    publisher,
    license,
    sha256,
    targets,
    verified: 'package-and-declared-evidence',
  };
}
