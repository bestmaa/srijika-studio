import { ensure, number, record, type Phase, type Sample, type Trace } from './schema.js';
import { evidence, type Finding } from './evidence.js';

const limits = [
  'medianMs',
  'p95Ms',
  'maxBytes',
  'maxCalls',
  'maxRegressionPercent',
  'minSamples',
] as const;
type Limits = Partial<Record<(typeof limits)[number], number>>;
export type Budget = { version: 1; warm?: Limits; cold?: Limits };

export function budget(raw: unknown): Budget {
  record(raw, ['version', 'warm', 'cold'], 'budget');
  ensure(raw['version'] === 1 && ('warm' in raw || 'cold' in raw), 'budget version or phase');
  for (const phase of ['warm', 'cold'] as const) {
    if (!(phase in raw)) continue;
    const v = raw[phase];
    record(v, [...limits], 'budget thresholds');
    ensure(Object.keys(v).length > 0, 'empty budget');
    for (const name of limits)
      if (name in v) {
        ensure(
          number(v[name], !name.endsWith('Ms') && name !== 'maxRegressionPercent'),
          'budget value',
        );
        if (name === 'minSamples')
          ensure(Number(v[name]) >= 1 && Number(v[name]) <= 5000, 'minimum sample count');
      }
  }
  return raw as unknown as Budget;
}

function summarize(operation: string, phase: Phase, items: Sample[]) {
  const sorted = items.map((x) => x.durationMs).sort((a, b) => a - b);
  const count = sorted.length;
  return {
    operation,
    phase,
    count,
    medianMs: (sorted[(count - 1) >> 1]! + sorted[count >> 1]!) / 2,
    p95Ms: count >= 20 ? sorted[Math.ceil(0.95 * count) - 1]! : null,
    failed: items.filter((x) => x.failed).length,
  };
}

function grouped(input: Trace) {
  const groups = new Map<string, Sample[]>();
  for (const sample of input.samples) {
    const key = sample.phase + '/' + sample.operation;
    let group = groups.get(key);
    if (!group) {
      group = [];
      groups.set(key, group);
    }
    group.push(sample);
  }
  return groups;
}

function exceeds(value: number, bound: number) {
  return value - bound > Number.EPSILON * 4 * Math.max(Math.abs(value), Math.abs(bound));
}

function checkLimit(items: Sample[], limits: Limits, comparing: boolean, base?: Sample[]) {
  const first = items[0]!;
  const group = summarize(first.operation, first.phase, items);
  const { operation, phase, medianMs, p95Ms, count, failed } = group;
  const findings: Finding[] = [];
  const flag = (code: string, message: string, n = 1) =>
    findings.push({ code, operation, phase, message, count: n });
  if (failed) flag('request-failed', 'At least one measurement failed.', failed);
  const enough = count >= (limits.minSamples ?? 1);
  if (!enough) flag('insufficient-samples', 'Collect more samples for this phase.');
  if (enough && !failed && limits.medianMs !== undefined && exceeds(medianMs, limits.medianMs))
    flag('median-budget', 'Median exceeds ' + limits.medianMs + ' ms.');
  if (limits.p95Ms !== undefined) {
    if (p95Ms === null) flag('p95-samples', 'Collect at least 20 samples for a p95 check.');
    else if (enough && !failed && exceeds(p95Ms, limits.p95Ms))
      flag('p95-budget', '95th percentile exceeds ' + limits.p95Ms + ' ms.');
  }
  for (const field of ['bytes', 'calls'] as const) {
    const bound = field === 'bytes' ? limits.maxBytes : limits.maxCalls;
    if (bound === undefined) continue;
    const missing = items.filter((x) => x[field] === undefined).length;
    if (missing) flag(field + '-missing', 'Capture ' + field + ' to verify this limit.', missing);
    const over = items.filter(
      (x) => (field === 'bytes' ? (x.bytes ?? 0) : (x.calls?.length ?? 0)) > bound,
    ).length;
    if (over) flag(field + '-budget', 'Exceeded ' + bound + ' ' + field + '.', over);
  }
  if (base) {
    const old = summarize(operation, phase, base);
    const threshold = limits.maxRegressionPercent ?? 10;
    if (old.failed || old.count < (limits.minSamples ?? 1))
      flag('baseline-unreliable', 'Collect a passing baseline with enough samples.');
    else if (!failed && enough && exceeds(medianMs, old.medianMs * (1 + threshold / 100)))
      flag(
        'regression',
        'Median rose from ' + old.medianMs + ' ms by more than ' + threshold + '%.',
      );
    return { group: { ...group, baselineMedianMs: old.medianMs }, findings };
  }
  if (!comparing && limits.maxRegressionPercent !== undefined)
    flag('baseline-required', 'Supply a matching baseline.');
  return { group, findings };
}

export function analyze(input: Trace, settings: Budget = { version: 1 }, baseline?: Trace) {
  ensure(!baseline || input.target === baseline.target, 'baseline target');
  const current = grouped(input);
  const previous = baseline ? grouped(baseline) : undefined;
  const findings = evidence(input.samples);
  const groups = [];
  for (const [key, samples] of current) {
    const { phase, operation } = samples[0]!;
    const { group, findings: issues } = checkLimit(
      samples,
      settings[phase] ?? {},
      !!previous,
      previous?.get(key),
    );
    groups.push(group);
    findings.push(...issues);
    if (previous && !previous.has(key))
      findings.push({
        phase,
        operation,
        count: 1,
        code: 'baseline-missing',
        message: 'New operation lacks a matching baseline.',
      });
  }
  for (const [key, samples] of previous ?? [])
    if (!current.has(key)) {
      const { phase, operation } = samples[0]!;
      findings.push({
        phase,
        operation,
        count: 1,
        code: 'operation-missing',
        message: 'Baseline operation was not measured.',
      });
    }
  for (const phase of ['warm', 'cold'] as const)
    if (settings[phase] && !groups.some((g) => g.phase === phase)) {
      findings.push({
        phase,
        operation: 'all',
        count: 1,
        code: 'phase-missing',
        message: 'Measure the configured phase.',
      });
    }
  return {
    version: 1 as const,
    target: input.target,
    groups,
    findings,
    passed: findings.length === 0,
  };
}
