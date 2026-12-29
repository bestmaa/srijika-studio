import {
  checkReport,
  type CheckReportOptions,
  type CheckReportProductPolicy,
} from './check-report.js';
import type { SrijikaArchitectureCheckResult } from './types.js';
import type { SrijikaUiDiagnosticCheckResult } from './ui-diagnostics.js';

export async function reactCheckReport(
  root: string,
  architecture: SrijikaArchitectureCheckResult | null,
  ui: SrijikaUiDiagnosticCheckResult | null,
  options: CheckReportOptions,
  productPolicy?: CheckReportProductPolicy,
) {
  const code = architecture?.diagnostics.filter((row) => row.severity === 'error') ?? [];
  const visual = ui?.diagnostics ?? [];
  const blocked = architecture?.adoption?.status === 'blocked';
  return checkReport(
    root,
    {
      profile: architecture ? (ui ? 'all' : 'code') : 'visual',
      status: code.length || visual.length || blocked ? 'failed' : 'passed',
      checked: (architecture?.checkedFiles ?? 0) + (ui?.checkedFiles ?? 0),
      counts: { code: code.length, visual: visual.length, blocked: Number(blocked) },
      ...(productPolicy && { productPolicy }),
      observations: [
        ...code.map((row) => ({
          layer: 'code' as const,
          code: row.ruleId ?? row.code,
          file: row.fileName,
          ...row.span,
          ...(row.targetFileName && { related: row.targetFileName }),
        })),
        ...visual.map(({ code, fileName, span }) => ({
          layer: 'visual' as const,
          code,
          file: span.fileName ?? fileName,
          line: span.line,
          column: span.column,
          start: span.start,
          end: span.end,
        })),
      ],
    },
    options,
  );
}
