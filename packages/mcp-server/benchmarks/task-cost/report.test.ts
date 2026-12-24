import assert from 'node:assert/strict';
import test from 'node:test';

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
import { compareReports, repeats, tasks, validateReport, type Role } from './report.ts';

function run(role: Role) {
  const candidate = role === 'candidate';
  const buildDigest = 'a'.repeat(64);
  const fixtures = Object.fromEntries(
    sizes.map((size) => {
      const expected = fixture(size).info;
      const sample = { bytes: candidate ? 200 : 2000, ms: 20, reads: 1 };
      const selected = candidate ? [pricingTest, requestTest] : [pricingTest];
      const executed = candidate ? selected : allTests;
      const request = 'request/' + requestTest + '#1';
      function edge(from: string, to: string, file: string) {
        return { from, to, file, line: 1, column: 1 };
      }
      return [
        size,
        {
          fixture: expected,
          samples: Object.fromEntries(
            tasks.map((task) => [
              task,
              {
                cold: sample,
                repeat: Array.from({ length: repeats }, (_, index) => ({
                  ...sample,
                  ms: 10 * index,
                })),
              },
            ]),
          ),
          clientUsage: Object.fromEntries(tasks.map((task) => [task, null])),
          schemas: { startup: { count: 4, bytes: 4000 }, afterCodeLoad: { count: 9, bytes: 9000 } },
          disk: {
            sourceBefore: expected.bytes,
            sourceAfterReads: expected.bytes,
            sourceAfterSetup: expected.bytes + (candidate ? 0 : 100),
            cacheAfterReads: 900,
            stateAfterReads: 0,
            originalsPreserved: true,
          },
          backend: {
            resources: expected.resources,
            cleanDiagnostics: 0,
            brokenDiagnostics: 1,
            brokenExit: 1,
            brokenCode: 'backend/declaration',
            brokenFile: declaration,
            brokenLine: 1,
          },
          react: {
            routinePassed: candidate,
            codeErrors: 0,
            visualCode: 'SRIJIKA2003',
            ownershipCode: 'SRIJIKA4101',
          },
          task: {
            target: selector,
            owner,
            declaration,
            nearbyContract: 'menu/contract/list',
            tests: selected,
            verification: candidate ? 'selected' : 'full-suite',
            fieldEdge: edge(selector, 'menu', declaration),
            pricingEdge: edge('file/' + pricingTest, 'file/' + pricing, pricingTest),
            requestEdge: edge('file/' + requestTest, request, requestTest),
            requestDestination: edge(
              request,
              candidate ? 'menu/contract/list' : 'uncertain/' + request,
              requestTest,
            ),
          },
          tests: {
            mode: candidate ? 'selected' : 'fallback',
            planExit: candidate ? 0 : 1,
            warningWithSource: !candidate,
            selected,
            executed,
            plannedPassed: executed.length,
            fullPassed: allTests.length,
            skipped: 0,
          },
          discovery: {
            before: appRoots,
            after: candidate ? appRoots : appRoots.filter((root) => root !== apiRoot),
            initExit: candidate ? 1 : 0,
            filesAdded: candidate ? 0 : 3,
            directBefore: selector,
            parentBefore: selector,
            mcpBefore: selector,
            directAfter: candidate ? selector : null,
            parentAfter: candidate ? selector : null,
            mcpAfter: candidate ? selector : null,
          },
        },
      ];
    }),
  );
  return validateReport({
    version: 1,
    role,
    environment: {
      node: 'v22.23.4',
      sdk: '1.32.2',
      platform: 'linux',
      architecture: 'x64',
      kernel: 'test',
      cpu: 'sample',
      logicalCpus: 8,
      tempRootBytes: 4,
      repeatCount: repeats,
      locale: 'C',
      timezone: 'UTC',
    },
    build: {
      revision: 'abcdef0',
      cli: '0.16.0',
      mcp: '0.16.0',
      cliDigest: buildDigest,
      mcpDigest: buildDigest,
    },
    fixtures,
  });
}

await test('keeps raw sizes, median and tail separate from optional client usage', () => {
  const baseline = run('baseline');
  const candidate = run('candidate');
  candidate.fixtures.large.clientUsage.taskBrief = {
    inputTokens: 500,
    outputTokens: 60,
    cachedInputTokens: null,
  };
  const report = compareReports(baseline, candidate);
  assert.deepEqual(report.fixtures['large']?.candidate.timings['taskBrief'], {
    cold: { bytes: 200, ms: 20, reads: 1, estimatedTokens: 67 },
    repeat: { medianMs: 20, p95Ms: 40, minBytes: 200, maxBytes: 200, maxEstimatedTokens: 67 },
  });
  assert.equal(report.fixtures['large']?.baseline.clientUsage.taskBrief, null);
  assert.deepEqual(report.fixtures['large']?.candidate.clientUsage.taskBrief, {
    inputTokens: 500,
    outputTokens: 60,
    cachedInputTokens: null,
  });
  assert.equal(report.fixtures['large']?.baseline.tests.mode, 'fallback');
  assert.equal(report.fixtures['large']?.candidate.tests.mode, 'selected');
});

await test('rejects skipped tests, missing runs and missing graph evidence', () => {
  const baseline = run('baseline');
  const candidate = run('candidate');
  const before = candidate.fixtures.small;
  assert.throws(() =>
    validateReport({
      ...candidate,
      fixtures: {
        ...candidate.fixtures,
        small: { ...before, tests: { ...before.tests, skipped: 1 } },
      },
    }),
  );
  before.samples.fullTests.repeat.pop();
  assert.throws(() => compareReports(baseline, candidate));
  before.samples.fullTests.repeat.push(before.samples.fullTests.cold);
  before.task.requestDestination.to = 'unrelated/contract/list';
  assert.throws(() => compareReports(baseline, candidate), /matched loopback edge/);
});

await test('rejects different fixture and environment revisions', () => {
  const baseline = run('baseline');
  const candidate = run('candidate');
  assert.notEqual(
    baseline.fixtures.small.fixture.revision,
    baseline.fixtures.large.fixture.revision,
  );
  assert(baseline.fixtures.large.fixture.files > baseline.fixtures.small.fixture.files);
  candidate.environment.kernel = 'different';
  assert.throws(() => compareReports(baseline, candidate), /Incompatible environment revisions/);
  candidate.environment.kernel = baseline.environment.kernel;
  candidate.fixtures.small.fixture.revision = '0'.repeat(64);
  assert.throws(() => compareReports(baseline, candidate), /fixture revision/);
});

await test('rejects lost API access and files written on a refused setup', () => {
  const baseline = run('baseline');
  const candidate = run('candidate');
  candidate.fixtures.large.discovery.parentAfter = null;
  assert.throws(() => compareReports(baseline, candidate), /previously reachable API/);
  candidate.fixtures.large.discovery.parentAfter = selector;
  candidate.fixtures.large.discovery.filesAdded = 1;
  assert.throws(() => compareReports(baseline, candidate), /Refused setup wrote files/);
});
