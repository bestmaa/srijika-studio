import { isBuiltin } from 'node:module';
import ts from 'typescript';
import { isSrijikaLibrarySpecifier } from '@srijika/architecture-rules';
import { untraceableLoader } from '../backend/architecture-loaders.js';
import { readArchitectureOptions } from '../backend/architecture-packages.js';
import { typescriptAnalyzer } from '../backend/typescript-analyzer.js';
import { libraryPackage, sourceLocation } from '../library-references.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { readBatches } from '../source-batches.js';
import { productFiles, readProductSource } from './files.js';
import { loadProductRules, policyFile } from './policy.js';
import {
  productProfiles,
  type ProductRuleDiagnostic,
  type ProductRuleReport,
  type ProductRules,
} from './profiles.js';

type At = Pick<ProductRuleDiagnostic, 'file' | 'line' | 'column'>;
const first = (file: string) => ({ file, line: 1, column: 1 });
const testFile = /\.(?:test|spec)\.(?:[cm]?[jt]s|[jt]sx)$/iu;
const declaration = /\.d\.[cm]?ts$/iu;

function scope(file: string, policy: ProductRules) {
  const test = !!policy.tests && file.startsWith(policy.tests.root + '/');
  const shared = file.startsWith(policy.sharedRoot + '/');
  const root = test && policy.tests ? policy.tests.root : policy.ownersRoot;
  const parts = file.slice(root.length + 1).split('/');
  const owner = !shared && parts.length > 1 ? parts[0] : undefined;
  return { owner, test, shared };
}

export async function checkProductRules(root: string): Promise<ProductRuleReport> {
  const policy = await loadProductRules(root);
  const report: ProductRuleReport = {
    version: 1,
    ok: true,
    enabled: !!policy?.enabled,
    policy,
    checkedFiles: 0,
    diagnostics: [],
    truncated: false,
  };
  if (!policy?.enabled) return report;
  const fs = await SrijikaProjectFileSystem.open(root);
  const files = await productFiles(fs, policy);
  const paths = new Set(files);
  const analyzer = typescriptAnalyzer(await readArchitectureOptions(fs));
  const owners = new Map<string, string>();
  const covered = new Set<string>();
  const { allow, deny } = policy.libraries;
  const preset = policy.profile === 'custom' ? undefined : productProfiles[policy.profile];

  function problem(code: string, { file, line, column }: At, message: string, remediation: string) {
    report.ok = false;
    if (report.diagnostics.length >= 500) report.truncated = true;
    else
      report.diagnostics.push({
        code: 'product/' + code,
        file,
        line,
        column,
        message,
        remediation,
      });
  }
  function unknown(at: At) {
    problem(
      'unresolved-import',
      at,
      'Cannot prove the target of this import.',
      'Use one literal package name or resolve a single script inside the configured roots.',
    );
  }

  let remaining = 16 * 1024 * 1024;
  for await (const input of readBatches(files, (path) => readProductSource(fs, path))) {
    remaining -= input.size;
    if (remaining < 0) throw new Error('Product scan exceeds 16 MiB of source.');
    const { path } = input;
    if (input.unsupported) {
      problem(
        'unsupported',
        first(path),
        'No product rule analysis for this language.',
        'Select JavaScript or TypeScript directories and run the native architecture check separately.',
      );
      continue;
    }
    report.checkedFiles++;
    const { owner, test, shared } = scope(path, policy);
    if (!owner && !shared)
      problem(
        'owner-layout',
        first(path),
        'Source has no owner directory.',
        'Place the file in a named owner directory or the shared root.',
      );
    if (owner && !test && !testFile.test(path) && !declaration.test(path) && !owners.has(owner))
      owners.set(owner, path);
    const facts = analyzer.analyze(input, paths);
    if (facts.diagnostics.length) {
      problem(
        'syntax',
        facts.diagnostics[0]!,
        'Source could not be parsed.',
        'Fix syntax before checking ownership.',
      );
      continue;
    }
    const excess = facts.meaningfulLines[policy.maxMeaningfulLines];
    if (excess)
      problem(
        'line-limit',
        excess,
        'File exceeds ' +
          policy.maxMeaningfulLines +
          (policy.maxMeaningfulLines === 1 ? ' meaningful line.' : ' meaningful lines.'),
        'Extract a smaller module inside this owner.',
      );
    const untraceable = untraceableLoader(facts.tree);
    function visit(node: ts.Node) {
      if (untraceable(node)) unknown(sourceLocation(node));
      ts.forEachChild(node, visit);
    }
    visit(facts.tree);
    for (const ref of facts.tree.referencedFiles) {
      const loc = facts.tree.getLineAndCharacterOfPosition(ref.pos);
      unknown({ file: path, line: loc.line + 1, column: loc.character + 1 });
    }
    for (const { target, specifier, location, typeOnly } of facts.imports) {
      if (target.kind === 'local') {
        const other = scope(target.path, policy);
        if (!other.shared && (!owner || owner !== other.owner || (!test && other.test))) {
          problem(
            'ownership',
            location,
            'This import crosses a private product boundary.' +
              (preset ? ' ' + preset.purpose : ''),
            'Keep private imports within the owner or move the common contract to ' +
              policy.sharedRoot +
              '.',
          );
        } else if (
          test &&
          owner &&
          !other.shared &&
          !other.test &&
          !typeOnly &&
          testFile.test(path) &&
          !testFile.test(target.path) &&
          !declaration.test(target.path)
        )
          covered.add(owner);
      } else if (target.kind === 'external' && specifier) {
        if (isBuiltin(specifier)) continue;
        if (!isSrijikaLibrarySpecifier(specifier)) {
          unknown(location);
          continue;
        }
        const name = libraryPackage(specifier);
        if (deny.includes(name) || (allow.length && !allow.includes(name)))
          problem(
            'library',
            location,
            'The product policy does not permit ' + name + '.',
            'Choose an allowed dependency or review libraries in ' + policyFile + '.',
          );
      } else unknown(location);
    }
  }
  if (!owners.size)
    problem(
      'owner-layout',
      first(policyFile),
      'No product owner sources found.',
      'Add a script such as ' +
        policy.ownersRoot +
        '/' +
        (preset?.example ?? 'orders/price.ts') +
        ' or correct ownersRoot.',
    );
  if (policy.tests)
    for (const [owner, path] of owners)
      if (!covered.has(owner))
        problem(
          'missing-test',
          first(path),
          'No matching test imports this owner.',
          'Add a .test or .spec script under ' +
            policy.tests.root +
            '/' +
            owner +
            '/ that imports an owner module.',
        );
  return report;
}
