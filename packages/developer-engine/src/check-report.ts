import { isAbsolute, relative, posix } from 'node:path';
import { inspectBackendProject } from './backend/compiler.js';
import { planAffectedTests } from './backend/affected-tests.js';
import { loadProjectImpact } from './backend/context.js';
import { sourceProperties } from './backend/context-ranking.js';
import { digest, type BackendImpactGraph, type ImpactLocation } from './backend/impact.js';
import { compareChecks, type CheckHistoryMode } from './check-history.js';
import { disclosurePolicy, discloseGraph } from './disclosure.js';
import { SrijikaProjectFileSystem, type SrijikaSafeTextFile } from './project-filesystem.js';
import type { ProductRuleDiagnostic } from './product-rules/index.js';

export interface CheckObservation extends ImpactLocation {
  layer: 'code' | 'visual' | 'backend' | 'test' | 'product-policy';
  code: string;
  related?: string;
  test?: string;
}

export interface CheckReportOptions {
  edited?: { file: string; line?: number };
  history: CheckHistoryMode;
}

export interface TestOutcome {
  passed: number;
  failed: number;
  unverified: number;
  success: boolean;
}

export interface CheckReportProductPolicy {
  status: 'passed' | 'failed';
  enabled: boolean;
  checkedFiles: number;
  diagnostics: readonly ProductRuleDiagnostic[];
  truncated: boolean;
}

interface CheckInput {
  profile: 'code' | 'visual' | 'all' | 'backend' | 'tests';
  status: 'passed' | 'failed' | 'incomplete';
  checked: number;
  counts: Record<string, number>;
  observations: CheckObservation[];
  productPolicy?: CheckReportProductPolicy;
  uncollected?: number;
  sources?: Map<string, string> | undefined;
  graph?: BackendImpactGraph;
  execution?: TestOutcome;
  investigation?: TestOutcome | 'unavailable';
  scope?: readonly string[];
}

function followUp(profile: CheckInput['profile']) {
  if (profile === 'tests') return ['srijika affected-tests --all --json'];
  if (profile === 'backend') return ['srijika backend check --json'];
  return ['srijika check --code', 'srijika check --visual', 'srijika check --all'];
}

function owner(file: string) {
  return (
    file.match(/^.*?(?:features|shared)\/[^/]+(?:\/(?:operations|slots|parts)\/[^/]+)*/)?.[0] ??
    posix.dirname(file)
  );
}

/** This report consumes the original result. Hiding evidence never changes its status. */
export async function checkReport(root: string, input: CheckInput, options: CheckReportOptions) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const policy = await disclosurePolicy(fs.root);
  const path = (file: string) => {
    const name = (isAbsolute(file) ? relative(fs.root, file) : file).replaceAll('\\', '/');
    return name.length <= 320 && policy.allowsPath(name) ? name : undefined;
  };
  const raw =
    input.graph ??
    (input.profile === 'backend'
      ? undefined
      : await loadProjectImpact(fs.root, undefined, { cache: 'off' })
          .then(({ graph }) => graph)
          .catch(() => undefined));
  const scope = raw && discloseGraph(raw, policy);
  const files = scope || input.sources ? new Map<string, string>() : null;
  for (const [file, hash] of input.sources ?? []) if (path(file)) files?.set(file, digest(hash));
  for (const node of scope?.graph.nodes ?? []) {
    const source = sourceProperties(node);
    if (source && path(node.location.file)) files?.set(node.location.file, source.hash);
  }
  const { profile, checked, productPolicy } = input;
  const status = productPolicy?.status === 'failed' ? 'failed' : input.status;
  const counts = productPolicy?.enabled
    ? { ...input.counts, productPolicy: productPolicy.diagnostics.length }
    : input.counts;
  const findings: CheckObservation[] = [
    ...input.observations,
    ...(productPolicy?.diagnostics.map(({ code, file, line, column }) => ({
      layer: 'product-policy' as const,
      code,
      file,
      line,
      column,
    })) ?? []),
  ];
  const rows = findings.flatMap(
    ({ file: rawFile, layer, code, line, column, start, end, related, test }) => {
      const file =
        layer === 'product-policy' && rawFile === '[withheld]' ? undefined : path(rawFile);
      if (!file || code.length > 100 || !policy.allowsText(code) || (test && !path(test)))
        return [];
      return [
        {
          file,
          layer,
          code,
          line,
          column,
          start,
          end,
          owner: owner(file),
          related: related && path(related),
          test: test && path(test),
        },
      ];
    },
  );
  const { changed, history } = await compareChecks(
    fs,
    options.history,
    [profile, input.scope, policy.revision],
    {
      files,
      checked,
      status,
      signature: [
        counts,
        rows.map((row) => [row.layer, row.code, row.file, row.line, row.column, row.test]).sort(),
      ],
    },
  );
  const edited = options.edited && path(options.edited.file) ? options.edited : undefined;
  const rank = (row: (typeof rows)[number]) => {
    if (edited && row.file === edited.file) return edited.line === row.line ? 0 : 1;
    if (edited && row.related === edited.file) return 2;
    if (changed.has(row.file)) return 3;
    return 4;
  };
  rows.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Number(a.layer === 'visual') - Number(b.layer === 'visual') ||
      (a.file === b.file ? a.line - b.line || a.column - b.column : a.file.localeCompare(b.file)),
  );
  const observations = rows.slice(0, 8).map((row) => {
    if (profile === 'tests' || profile === 'backend') return row;
    if (scope) {
      try {
        const linked = planAffectedTests(scope.graph, ['file:' + row.file]);
        return {
          ...row,
          linkedTests: linked.tests
            .filter((t) => path(t.file))
            .slice(0, 2)
            .map((t) => t.file),
          coverage: scope.withheld || linked.mode === 'fallback' ? 'unknown' : 'linked',
        };
      } catch {
        // Incomplete static test evidence does not invalidate the primary check.
      }
    }
    return { ...row, coverage: 'unknown' };
  });
  const report = () => {
    const possibleCauses = observations.flatMap((row, index) => {
      const basis = ['edited-line', 'edited-file', 'related-edit', 'changed-since-verification'][
        rank(row)
      ];
      return basis ? [{ observation: index, basis }] : [];
    });
    return {
      version: 1,
      profile,
      status,
      checked,
      counts,
      ...(input.execution && { execution: input.execution }),
      ...(input.investigation && { investigation: input.investigation }),
      ...(productPolicy && {
        productPolicy: {
          status: productPolicy.status,
          enabled: productPolicy.enabled,
          checkedFiles: productPolicy.checkedFiles,
          truncated: productPolicy.truncated,
        },
      }),
      observations,
      possibleCauses,
      history,
      withheld: findings.length - rows.length,
      omitted: rows.length - observations.length + (input.uncollected ?? 0),
      followUp: followUp(profile),
    };
  };
  while (observations.length && Buffer.byteLength(JSON.stringify(report())) > 8192)
    observations.pop();
  return report();
}

export async function backendCheckReport(
  root: string,
  options: CheckReportOptions,
  productPolicy?: CheckReportProductPolicy,
) {
  const sources = new Map<string, SrijikaSafeTextFile>();
  const snapshot = await inspectBackendProject(
    root,
    'typescript',
    new Map(),
    undefined,
    sources,
  ).catch(() => null);
  const errors = snapshot?.result.diagnostics ?? [];
  return checkReport(
    root,
    {
      profile: 'backend',
      status: errors.length ? 'failed' : snapshot?.result.model ? 'passed' : 'incomplete',
      checked: sources.size,
      counts: { errors: errors.length },
      ...(productPolicy && { productPolicy }),
      sources: snapshot
        ? new Map([...sources].map(([path, { source }]) => [path, digest(source)]))
        : undefined,
      observations: errors.map(({ file, line, column, start, end, code }) => ({
        layer: 'backend',
        file,
        line,
        column,
        start,
        end,
        code,
      })),
    },
    options,
  );
}
