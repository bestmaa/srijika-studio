import { isDeepStrictEqual } from 'node:util';

export const checksum = 986318111;
export const repeats = 20;
export const profile = ['--edition=2024', '-Copt-level=3', '-Cpanic=abort', '-Cstrip=symbols'];
export const workload = 'fill-page-v1';
export const targets = ['native', 'browser'] as const;
type Target = (typeof targets)[number];
export interface Artifact {
  sha256: string;
  rawBytes: number;
  gzipBytes: number;
}
export type Sample = [
  startupUs: number,
  initializeUs: number,
  before: number | null,
  after: number | null,
  result: number,
];
export interface Scenario {
  artifact: Artifact;
  status: 'measured' | 'runtime-missing' | 'failed';
  samples: Sample[];
}
export interface Build {
  workload: string;
  profile: string[];
  source: string;
  compiler: string;
  nativeTarget: string;
  webTarget: string;
}
export interface Report {
  version: 1;
  build: Build;
  runtime: { platform: string; arch: string; cpu: string; node: string; browser: string | null };
  native: Scenario;
  browser: Scenario;
}
const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
const hash = (value: string) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const text = (value: string) => typeof value === 'string' && !!value && value.length <= 180;
export function validBuild(build: Build) {
  return (
    build.workload === workload &&
    hash(build.source) &&
    text(build.compiler) &&
    text(build.nativeTarget) &&
    build.webTarget === 'wasm32-unknown-unknown' &&
    isDeepStrictEqual(build.profile, profile)
  );
}
function valid(report: Report) {
  const runtime = report.runtime;
  if (
    report.version !== 1 ||
    !validBuild(report.build) ||
    ![runtime.platform, runtime.arch, runtime.cpu, runtime.node].every(text) ||
    (runtime.browser !== null && !text(runtime.browser))
  )
    return false;
  return targets.every((target) => {
    const row = report[target];
    const { sha256, rawBytes, gzipBytes } = row.artifact;
    if (
      !hash(sha256) ||
      !count(rawBytes) ||
      !rawBytes ||
      !count(gzipBytes) ||
      !gzipBytes ||
      !Array.isArray(row.samples)
    )
      return false;
    if (row.status !== 'measured')
      return ['runtime-missing', 'failed'].includes(row.status) && !row.samples.length;
    if (target === 'browser' && !runtime.browser) return false;
    return (
      row.samples.length === repeats + 1 &&
      row.samples.every((sample) => {
        const [start, init, before, after, result] = sample;
        return (
          sample.length === 5 &&
          count(start) &&
          count(init) &&
          result === checksum &&
          ((before === null && after === null) ||
            (target === 'browser' &&
              before !== null &&
              after !== null &&
              count(before) &&
              count(after) &&
              after >= before &&
              before % 65536 === 0 &&
              after % 65536 === 0))
        );
      })
    );
  });
}
function series(data: number[]) {
  const cold = data[0]!;
  const ordered = data.slice(1).sort((a, b) => a - b);
  const middle = repeats / 2;
  return {
    cold,
    median: (ordered[middle - 1]! + ordered[middle]!) / 2,
    p95: ordered[Math.ceil(repeats * 0.95) - 1]!,
    max: Math.max(...data),
  };
}
function summarize({ status, samples, artifact }: Scenario) {
  const measured = status === 'measured';
  const memory = measured && samples.every((s) => s[2] !== null && s[3] !== null);
  return {
    status,
    rawBytes: artifact.rawBytes,
    gzipBytes: artifact.gzipBytes,
    sha256: artifact.sha256,
    repeats: Math.max(0, samples.length - 1),
    startupUs: measured ? series(samples.map((s) => s[0])) : null,
    initializeUs: measured ? series(samples.map((s) => s[1])) : null,
    initialBytes: memory ? series(samples.map((s) => s[2]!)) : null,
    growthBytes: memory ? series(samples.map((s) => s[3]! - s[2]!)) : null,
  };
}
export function summary(report: Report) {
  if (!valid(report)) throw new Error('Incomplete or invalid measurement.');
  return { native: summarize(report.native), browser: summarize(report.browser) };
}

function differences(
  target: Target,
  a: ReturnType<typeof summarize>,
  b: ReturnType<typeof summarize>,
) {
  const regressions: string[] = [];
  for (const metric of ['rawBytes', 'gzipBytes'] as const)
    if (b[metric] > a[metric]) regressions.push(target + '.' + metric);
  for (const metric of ['startupUs', 'initializeUs', 'initialBytes', 'growthBytes'] as const) {
    const left = a[metric],
      right = b[metric];
    if (!left || !right) continue;
    if (!metric.endsWith('Us') && right.max > left.max)
      regressions.push([target, metric, 'max'].join('.'));
    for (const stat of ['median', 'p95'] as const) {
      const tolerance = metric.endsWith('Us') ? Math.max(100, left[stat] * 0.1) : 0;
      if (right[stat] - left[stat] > tolerance) regressions.push([target, metric, stat].join('.'));
    }
  }
  return regressions;
}

export function compare(baseline: Report, candidate: Report) {
  const before = summary(baseline),
    after = summary(candidate);
  const missing = [before, after].some(
    (row) => row.native.status !== 'measured' || row.browser.status !== 'measured',
  );
  if (missing) return { status: 'incomplete' as const };
  if (
    !isDeepStrictEqual(baseline.runtime, candidate.runtime) ||
    !isDeepStrictEqual(baseline.build, candidate.build)
  )
    return { status: 'incompatible' as const };
  const regressions = targets.flatMap((target) =>
    differences(target, before[target], after[target]),
  );
  const incomplete = !before.browser.growthBytes || !after.browser.growthBytes;
  return {
    status: regressions.length ? 'regression' : incomplete ? 'incomplete' : 'within-tolerance',
    incomplete,
    regressions,
    before,
    after,
  };
}
