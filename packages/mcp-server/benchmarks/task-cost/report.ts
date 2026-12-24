import assert from 'node:assert/strict';
import * as z from 'zod/v4';
import {
  allTests,
  apiRoot,
  appRoots,
  declaration,
  fixture,
  owner,
  pricing,
  pricingTest,
  requestTest,
  selector,
  sizes,
} from './fixtures.ts';

export const repeats = 5;
export const roles = ['baseline', 'candidate'] as const;
export type Role = (typeof roles)[number];
export const tasks = [
  'backendClean',
  'backendBroken',
  'reactRoutine',
  'taskBrief',
  'contextDisk',
  'discover',
  'affectedPlan',
  'plannedTests',
  'fullTests',
] as const;

const count = z.number().int().nonnegative();
const positive = z.number().int().positive();
const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const version = z.string().regex(/^v?[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9a-z.-]+)?$/i);
export const sample = z.strictObject({
  bytes: positive,
  ms: z.number().nonnegative(),
  reads: positive,
});
const timing = z.strictObject({ cold: sample, repeat: z.array(sample).length(repeats) });
const schemaList = z.strictObject({ count: positive, bytes: positive });
const edge = z.strictObject({
  from: z.string(),
  to: z.string(),
  file: z.string(),
  line: positive,
  column: positive,
});
const focus = z.literal(selector).nullable();

export const usageRow = z.strictObject({
  inputTokens: count.nullable(),
  outputTokens: count.nullable(),
  cachedInputTokens: count.nullable(),
});
export const usageFile = z.strictObject({
  small: z.partialRecord(z.enum(tasks), usageRow).optional(),
  large: z.partialRecord(z.enum(tasks), usageRow).optional(),
});
const usage = z.record(z.enum(tasks), usageRow.nullable());

const result = z.strictObject({
  fixture: z.strictObject({
    revision: hash,
    resources: positive,
    files: positive,
    bytes: positive,
  }),
  samples: z.record(z.enum(tasks), timing),
  clientUsage: usage,
  schemas: z.strictObject({ startup: schemaList, afterCodeLoad: schemaList }),
  disk: z.strictObject({
    sourceBefore: count,
    sourceAfterReads: count,
    sourceAfterSetup: count,
    cacheAfterReads: positive,
    stateAfterReads: count,
    originalsPreserved: z.literal(true),
  }),
  backend: z.strictObject({
    resources: positive,
    cleanDiagnostics: z.literal(0),
    brokenDiagnostics: z.literal(1),
    brokenExit: z.literal(1),
    brokenCode: z.literal('backend/declaration'),
    brokenFile: z.literal(declaration),
    brokenLine: positive,
  }),
  react: z.strictObject({
    routinePassed: z.boolean(),
    codeErrors: z.literal(0),
    visualCode: z.literal('SRIJIKA2003'),
    ownershipCode: z.literal('SRIJIKA4101'),
  }),
  task: z.strictObject({
    target: z.literal(selector),
    owner: z.literal(owner),
    declaration: z.literal(declaration),
    nearbyContract: z.literal('menu/contract/list'),
    tests: z.array(z.enum(allTests)),
    verification: z.enum(['selected', 'full-suite']),
    fieldEdge: edge,
    pricingEdge: edge,
    requestEdge: edge,
    requestDestination: edge,
  }),
  tests: z.strictObject({
    mode: z.enum(['selected', 'fallback']),
    planExit: z.union([z.literal(0), z.literal(1)]),
    warningWithSource: z.boolean(),
    selected: z.array(z.enum(allTests)),
    executed: z.array(z.enum(allTests)).nonempty(),
    plannedPassed: positive,
    fullPassed: z.literal(allTests.length),
    skipped: z.literal(0),
  }),
  discovery: z.strictObject({
    before: z.array(z.enum(appRoots)),
    after: z.array(z.enum(appRoots)),
    initExit: z.union([z.literal(0), z.literal(1)]),
    filesAdded: count,
    directBefore: z.literal(selector),
    parentBefore: z.literal(selector),
    mcpBefore: z.literal(selector),
    directAfter: focus,
    parentAfter: focus,
    mcpAfter: focus,
  }),
});

const environment = z.strictObject({
  node: version,
  sdk: version,
  platform: z.string().min(1),
  architecture: z.string().min(1),
  kernel: z.string().min(1),
  cpu: z.string().min(1),
  logicalCpus: positive,
  tempRootBytes: positive,
  repeatCount: z.literal(repeats),
  locale: z.literal('C'),
  timezone: z.literal('UTC'),
});

export const reportSchema = z.strictObject({
  version: z.literal(1),
  role: z.enum(roles),
  environment,
  build: z.strictObject({
    revision: z.string().regex(/^[0-9a-f]{7,40}$/),
    cli: version,
    mcp: version,
    cliDigest: hash,
    mcpDigest: hash,
  }),
  fixtures: z.record(z.enum(sizes), result),
});
export type Report = z.infer<typeof reportSchema>;
export type Sample = z.infer<typeof sample>;
export type Evidence = z.infer<typeof result>;
export type Task = (typeof tasks)[number];

export function validateReport(input: unknown): Report {
  const report = reportSchema.parse(input);
  for (const size of sizes) {
    const measured = report.fixtures[size];
    const expected = fixture(size).info;
    assert.deepEqual(measured.fixture, expected, 'Incompatible ' + size + ' fixture revision.');
    assert.equal(measured.backend.resources, expected.resources, 'Incomplete backend check.');
    assert.equal(
      measured.react.routinePassed,
      report.role === 'candidate',
      'Unexpected routine check result.',
    );
    assert.equal(measured.disk.sourceBefore, expected.bytes, 'Unexpected starting fixture size.');
    assert.equal(
      measured.disk.sourceAfterReads,
      expected.bytes,
      'Read-only workload changed files.',
    );
    assert(
      measured.schemas.afterCodeLoad.count > measured.schemas.startup.count,
      'Missing loaded schemas.',
    );
    assert(
      measured.schemas.afterCodeLoad.bytes > measured.schemas.startup.bytes,
      'Missing schema bytes.',
    );

    const { task, tests, discovery } = measured;
    assert.deepEqual(discovery.before, appRoots, 'Missing app roots before setup.');
    assert.deepEqual(
      [task.fieldEdge.from, task.fieldEdge.to, task.fieldEdge.file],
      [selector, 'menu', declaration],
      'Missing field ownership edge.',
    );
    assert.deepEqual(
      [task.pricingEdge.from, task.pricingEdge.to, task.pricingEdge.file],
      ['file/' + pricingTest, 'file/' + pricing, pricingTest],
      'Missing selected-test import evidence.',
    );
    const request = 'request/' + requestTest + '#1';
    assert.deepEqual(
      [task.requestEdge.from, task.requestEdge.to, task.requestEdge.file],
      ['file/' + requestTest, request, requestTest],
      'Missing request call site.',
    );

    assert.deepEqual(task.tests, tests.selected, 'Task brief and affected-test plan disagree.');
    assert.equal(
      tests.plannedPassed,
      tests.executed.length,
      'Selection did not execute completely.',
    );
    assert.equal(task.requestDestination.file, requestTest, 'Missing request source evidence.');
    assert.equal(task.requestDestination.from, request, 'Missing request source edge.');
    if (tests.mode === 'selected') {
      assert.equal(tests.planExit, 0);
      assert.equal(tests.warningWithSource, false);
      assert.equal(task.verification, 'selected');
      assert.deepEqual(tests.selected, [pricingTest, requestTest]);
      assert.deepEqual(tests.executed, tests.selected);
      assert.equal(
        task.requestDestination.to,
        'menu/contract/list',
        'Missing matched loopback edge.',
      );
    } else {
      assert.equal(report.role, 'baseline', 'Candidate did not select the provably local request.');
      assert.equal(tests.planExit, 1);
      assert.equal(
        tests.warningWithSource,
        true,
        'Fallback lacked the unresolved source location.',
      );
      assert.equal(task.verification, 'full-suite');
      assert.deepEqual(tests.selected, [pricingTest]);
      assert.deepEqual(tests.executed, allTests);
      assert.equal(task.requestDestination.to, 'uncertain/' + request);
    }

    const retained =
      discovery.directAfter === selector &&
      discovery.parentAfter === selector &&
      discovery.mcpAfter === selector;
    if (discovery.initExit === 1) {
      assert.equal(discovery.filesAdded, 0, 'Refused setup wrote files.');
      assert.equal(
        measured.disk.sourceAfterSetup,
        expected.bytes,
        'Refused setup grew the project.',
      );
      assert(retained, 'Refused setup broke a previously reachable API.');
      assert.deepEqual(discovery.after, appRoots);
    } else if (retained) {
      assert(discovery.filesAdded > 0, 'Successful setup produced no manifest.');
      assert.deepEqual(discovery.after, appRoots);
    } else {
      assert.equal(report.role, 'baseline', 'Successful setup made the API unreachable.');
      assert(discovery.filesAdded > 0, 'Missing evidence of the prior setup behavior.');
      assert.deepEqual(
        discovery.after,
        appRoots.filter((root) => root !== apiRoot),
      );
      assert.equal(discovery.directAfter, null);
      assert.equal(discovery.parentAfter, null);
    }
  }
  return report;
}

function summarize(samples: Evidence['samples'][Task]) {
  const sorted = samples.repeat.map((run) => run.ms).sort((a, b) => a - b);
  const medianMs = sorted[Math.floor(sorted.length / 2)]!;
  const p95Ms = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
  const repeatBytes = samples.repeat.map((run) => run.bytes);
  return {
    cold: { ...samples.cold, estimatedTokens: Math.ceil(samples.cold.bytes / 3) },
    repeat: {
      medianMs,
      p95Ms,
      minBytes: Math.min(...repeatBytes),
      maxBytes: Math.max(...repeatBytes),
      maxEstimatedTokens: Math.ceil(Math.max(...repeatBytes) / 3),
    },
  };
}

export function compareReports(previous: unknown, next: unknown) {
  const baseline = validateReport(previous);
  const candidate = validateReport(next);
  assert.equal(baseline.role, 'baseline', 'First report must use the baseline workflow.');
  assert.equal(candidate.role, 'candidate', 'Second report must use the candidate workflow.');
  assert.deepEqual(
    candidate.environment,
    baseline.environment,
    'Incompatible environment revisions.',
  );

  function side(report: Report, size: (typeof sizes)[number]) {
    const result = report.fixtures[size];
    const { samples, ...evidence } = result;
    return {
      ...evidence,
      timings: Object.fromEntries(tasks.map((task) => [task, summarize(samples[task])])),
    };
  }

  return {
    version: 1,
    environment: candidate.environment,
    builds: { baseline: baseline.build, candidate: candidate.build },
    fixtures: Object.fromEntries(
      sizes.map((size) => [
        size,
        { baseline: side(baseline, size), candidate: side(candidate, size) },
      ]),
    ),
  };
}
