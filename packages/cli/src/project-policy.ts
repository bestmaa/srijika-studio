import {
  diagnosticExport,
  disclosurePolicy,
  loadProductRules,
  productFindingForError,
  productFindings,
  resolveContextSelection,
  SrijikaProjectFileSystem,
  visibleProductFindings,
  type ProductRuleDiagnostic,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export const projectPolicyFile = 'srijika.rules.json';

export interface ProjectPolicyCheck {
  status: 'passed' | 'failed';
  enabled: boolean;
  checkedFiles: number;
  diagnostics: ProductRuleDiagnostic[];
  truncated: boolean;
}

export async function checkProjectPolicy(root: string): Promise<ProjectPolicyCheck | undefined> {
  const report = await productFindings(root);
  if (!report.policy && report.ok) return;
  return {
    status: report.ok ? 'passed' : 'failed',
    enabled: report.enabled,
    checkedFiles: report.checkedFiles,
    diagnostics: await visibleProductFindings(root, report.diagnostics),
    truncated: report.truncated,
  };
}

export function projectPolicyDetails(policy: ProjectPolicyCheck) {
  if (!policy.enabled) return ['Product policy is disabled in ' + projectPolicyFile + '.'];
  const details = policy.diagnostics.map(
    ({ file, line, column, code, message, remediation }) =>
      `${file}:${line}:${column} ${code} ${message} ${remediation}`,
  );
  if (policy.truncated) details.push('Additional product policy findings remain.');
  return details;
}

export function printProjectPolicy(policy: ProjectPolicyCheck | undefined) {
  if (!policy) return;
  for (const details of projectPolicyDetails(policy)) console.error(details);
  if (policy.enabled)
    console.log(`Product policy ${policy.status} in ${policy.checkedFiles} file(s).`);
}

export function summarizeProjectPolicy(policy: ProjectPolicyCheck) {
  const diagnostics = policy.diagnostics.slice(0, 4).map((diagnostic) => ({
    ...diagnostic,
    file: shorten(diagnostic.file, 240),
    message: shorten(diagnostic.message, 320),
    remediation: shorten(diagnostic.remediation, 320),
  }));
  const diagnosticCount = policy.diagnostics.length;
  const truncated =
    policy.truncated ||
    diagnosticCount > diagnostics.length ||
    diagnostics.some(
      (diagnostic, index) =>
        diagnostic.file !== policy.diagnostics[index]!.file ||
        diagnostic.message !== policy.diagnostics[index]!.message ||
        diagnostic.remediation !== policy.diagnostics[index]!.remediation,
    );
  return { ...policy, diagnostics, diagnosticCount, truncated };
}

function shorten(value: string, limit: number) {
  return value.length > limit
    ? value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
    : value;
}

export function productPolicyReadFailure(error: unknown) {
  return error instanceof Error && error.message.includes(projectPolicyFile);
}

export async function runProjectPolicy(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['project', 'app', 'json']);
  const [directory, ...extra] = parsed.positionals;
  const project = stringOption(parsed, 'project');
  if (extra.length || (directory && project)) throw new Error('Provide one project directory.');
  const start = directory ?? project ?? process.cwd();
  const app = stringOption(parsed, 'app');
  const root =
    app === undefined
      ? (await SrijikaProjectFileSystem.open(start)).root
      : (await resolveContextSelection(start, app)).root;
  const json = booleanOption(parsed, 'json');
  let rules;
  try {
    rules = await loadProductRules(root);
  } catch (error) {
    const diagnostics = await visibleProductFindings(root, [productFindingForError(error)]);
    if (json) console.log(JSON.stringify({ version: 1, status: 'failed', diagnostics }, null, 2));
    else
      for (const detail of projectPolicyDetails({
        status: 'failed',
        enabled: true,
        checkedFiles: 0,
        diagnostics,
        truncated: false,
      }))
        console.error(detail);
    return 1;
  }
  if (!rules) {
    if (json)
      console.log(JSON.stringify({ version: 1, status: 'unconfigured', policy: null }, null, 2));
    else console.log('No product policy is configured in this project.');
    return 0;
  }
  const disclosure = await disclosurePolicy(root);
  const result = {
    version: 1,
    status: rules.enabled ? 'enabled' : 'disabled',
    policy: diagnosticExport(rules, disclosure),
  };
  if (json) console.log(JSON.stringify(result, null, 2));
  else console.log(`Product policy ${result.status}\n${JSON.stringify(result.policy, null, 2)}`);
  return 0;
}
