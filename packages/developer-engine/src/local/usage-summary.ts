import { assertSameMeasurement, type Sample, tasks } from './usage-store.js';

export type Rates = Record<'input' | 'cached' | 'output', number | null>;
type Entry = Sample & { app?: string };

function cost(row: Sample, estimate: number | null, rates: Rates) {
  if (row.reportedUSD !== undefined) return row.reportedUSD;
  if (estimate !== null) return rates.input === null ? null : (estimate * rates.input) / 1e6;
  if (Object.values(rates).every((rate) => rate === null)) return null;
  let total = 0;
  for (const key of ['input', 'cached', 'output'] as const) {
    const count = row[key],
      rate = rates[key];
    if (count === null || (count > 0 && rate === null)) return null;
    total += count * (rate ?? 0);
  }
  return total / 1e6;
}

function sum(values: (number | null)[]) {
  const known = values.filter((value) => value !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

function priced(entry: Entry, rates: Rates) {
  const row = { ...entry };
  delete row.requestHash;
  const measured =
    row.totalInput !== undefined ||
    row.input !== null ||
    row.cached !== null ||
    row.output !== null;
  const estimatedTokens = row.bytes === null || measured ? null : Math.ceil(row.bytes / 3);
  return {
    ...row,
    totalInput:
      row.totalInput ?? (row.input !== null && row.cached !== null ? row.input + row.cached : null),
    measured,
    estimatedTokens,
    costUSD: cost(row, estimatedTokens, rates),
  };
}

type Priced = ReturnType<typeof priced>;
function summarize(rows: Priced[]) {
  const unpriced = rows.filter((row) => row.costUSD === null).length;
  const reused = sum(rows.map((r) => r.reused)),
    parsed = sum(rows.map((r) => r.parsed));
  return {
    count: rows.length,
    bytes: sum(rows.map((r) => r.bytes)),
    elapsedMs: sum(rows.map((r) => r.elapsedMs)),
    totalInput: sum(rows.map((r) => r.totalInput)),
    input: sum(rows.map((r) => r.input)),
    cached: sum(rows.map((r) => r.cached)),
    output: sum(rows.map((r) => r.output)),
    reasoning: sum(rows.map((r) => r.reasoning ?? null)),
    estimatedTokens: sum(rows.map((r) => r.estimatedTokens)),
    reused,
    parsed,
    reportedUSD: sum(rows.map((r) => r.reportedUSD ?? null)),
    estimatedCostUSD: sum(rows.map((r) => (r.reportedUSD === undefined ? r.costUSD : null))),
    costUSD: unpriced ? null : sum(rows.map((r) => r.costUSD)),
    unpriced,
  };
}

function grouped(rows: Priced[], key: 'app' | 'feature' | 'model' | 'provider') {
  const groups = new Map<string, Priced[]>();
  for (const row of rows) {
    const name = row[key];
    if (!name) continue;
    const group = groups.get(name) ?? [];
    group.push(row);
    groups.set(name, group);
  }
  return [...groups.keys()].sort().map((name) => ({ name, ...summarize(groups.get(name)!) }));
}

export function usageSummary(samples: Entry[], rates: Rates) {
  const requests = new Map<string, Sample>();
  const rows: Priced[] = [];
  for (const row of samples) {
    if (row.requestHash) {
      const earlier = requests.get(row.requestHash);
      if (earlier) {
        assertSameMeasurement(earlier, row);
        continue;
      }
      requests.set(row.requestHash, row);
    }
    rows.push(priced(row, rates));
  }
  rows.sort((a, b) => b.at - a.at);
  const totals = summarize(rows);
  const byTask = tasks.flatMap((task) => {
    const selected = rows.filter((sample) => sample.task === task);
    if (!selected.length) return [];
    return [{ task, ...summarize(selected) }];
  });
  return {
    ratesPerMillionUSD: rates,
    totals,
    byTask,
    byApp: grouped(rows, 'app'),
    byFeature: grouped(rows, 'feature'),
    byModel: grouped(rows, 'model'),
    byProvider: grouped(rows, 'provider'),
    duplicates: samples.length - rows.length,
    rows,
  };
}

export type UsageSummary = ReturnType<typeof usageSummary>;
