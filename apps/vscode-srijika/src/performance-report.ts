interface Measurement {
  operation: string;
  phase: 'cold' | 'warm';
  count: number;
}

interface Group extends Measurement {
  medianMs: number;
  p95Ms: number | null;
  failed: number;
}

export interface Finding extends Measurement {
  code: string;
  message: string;
  file?: string;
  line?: number;
}

export interface PerformanceReport {
  version: 1;
  target: string;
  groups: Group[];
  findings: Finding[];
  passed: boolean;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function label(value: unknown) {
  return typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_.:-]{0,79}$/u.test(value);
}

function measurement(value: Record<string, unknown>) {
  const count = value['count'];
  return (
    label(value['operation']) &&
    (value['phase'] === 'warm' || value['phase'] === 'cold') &&
    typeof count === 'number' &&
    Number.isSafeInteger(count) &&
    count > 0 &&
    count <= 5000
  );
}

function duration(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function group(value: unknown): value is Group {
  if (!record(value) || !measurement(value)) return false;
  const failed = value['failed'];
  return (
    duration(value['medianMs']) &&
    (value['p95Ms'] === null || duration(value['p95Ms'])) &&
    typeof failed === 'number' &&
    Number.isSafeInteger(failed) &&
    failed >= 0 &&
    failed <= Number(value['count'])
  );
}

function finding(value: unknown): value is Finding {
  if (!record(value) || !measurement(value) || !label(value['code'])) return false;
  const { message, file, line } = value;
  if (
    typeof message !== 'string' ||
    !message.trim() ||
    message.length > 500 ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(message)
  )
    return false;
  if (file === undefined && line === undefined) return true;
  return (
    typeof file === 'string' &&
    file.length <= 220 &&
    file.split('/').every((part) => /^[\w@-][\w@.-]*$/u.test(part)) &&
    typeof line === 'number' &&
    Number.isSafeInteger(line) &&
    line > 0 &&
    line <= 0x7fffffff
  );
}

export function parsePerformanceReport(stdout: string): PerformanceReport {
  const invalid = new Error(
    'Expected a valid performance report. Check that the CLI supports performance inspect --json.',
  );
  let result: unknown;
  try {
    result = JSON.parse(stdout);
  } catch {
    throw invalid;
  }
  if (!record(result)) throw invalid;
  const { version, target, groups, findings, passed } = result;
  if (version !== undefined && version !== 1)
    throw new Error(
      'Unsupported performance report version. Use a CLI that produces version 1 reports.',
    );
  if (
    version !== 1 ||
    typeof target !== 'string' ||
    !label(target) ||
    !Array.isArray(groups) ||
    !groups.length ||
    groups.length > 5000 ||
    !groups.every(group) ||
    !Array.isArray(findings) ||
    !findings.every(finding) ||
    typeof passed !== 'boolean' ||
    passed !== (findings.length === 0)
  )
    throw invalid;
  return { version, target, groups, findings, passed };
}

export const diagnosticLimit = 200;
export function performanceSummary(report: PerformanceReport, folder: string) {
  const { groups, findings, target } = report;
  const quantity = (n: number, name: string) => n + ' ' + name + (n === 1 ? '' : 's');
  const outcome = report.passed
    ? 'No findings.'
    : quantity(findings.length, 'finding') + '. Review Problems with F8.';
  const lines = [[folder, target, quantity(groups.length, 'group'), outcome].join(' · ')];
  for (const item of groups.slice(0, 12)) {
    const p95 = item.p95Ms === null ? 'needs 20 samples' : item.p95Ms + ' ms';
    lines.push(
      `${item.operation} [${item.phase}]  ${quantity(item.count, 'sample')}, median ${item.medianMs} ms, p95 ${p95}, failures ${item.failed}`,
    );
  }
  if (groups.length > 12 || findings.length > diagnosticLimit)
    lines.push(
      'Showing up to 12 groups and 200 diagnostics. Run srijika performance inspect for the full report.',
    );
  return lines;
}
