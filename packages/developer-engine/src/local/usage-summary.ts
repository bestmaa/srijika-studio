import { type Sample, tasks } from './usage-store.js';

export type Rates = Record<'input' | 'cached' | 'output', number | null>;
function cost(row: Sample, estimate: number | null, rates: Rates) {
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

function priced(row: Sample, rates: Rates) {
  const measured = row.input !== null || row.cached !== null || row.output !== null;
  const estimatedTokens = row.bytes === null ? null : Math.ceil(row.bytes / 3);
  return {
    ...row,
    measured,
    estimatedTokens,
    costUSD: cost(row, measured ? null : estimatedTokens, rates),
  };
}

function summarize(rows: ReturnType<typeof priced>[]) {
  const unpriced = rows.filter((row) => row.costUSD === null).length;
  const reused = sum(rows.map((r) => r.reused)),
    parsed = sum(rows.map((r) => r.parsed));
  return {
    count: rows.length,
    bytes: sum(rows.map((r) => r.bytes)),
    elapsedMs: sum(rows.map((r) => r.elapsedMs)),
    input: sum(rows.map((r) => r.input)),
    cached: sum(rows.map((r) => r.cached)),
    output: sum(rows.map((r) => r.output)),
    estimatedTokens: sum(rows.map((r) => r.estimatedTokens)),
    reused,
    parsed,
    costUSD: unpriced ? null : sum(rows.map((r) => r.costUSD)),
    unpriced,
  };
}

export function usageSummary(samples: Sample[], rates: Rates) {
  const rows = samples.map((row) => priced(row, rates)).sort((a, b) => b.at - a.at);
  const totals = summarize(rows);
  const byTask = tasks.flatMap((task) => {
    const selected = rows.filter((sample) => sample.task === task);
    if (!selected.length) return [];
    return [{ task, ...summarize(selected) }];
  });
  return { ratesPerMillionUSD: rates, totals, byTask, rows };
}

export type UsageSummary = ReturnType<typeof usageSummary>;
