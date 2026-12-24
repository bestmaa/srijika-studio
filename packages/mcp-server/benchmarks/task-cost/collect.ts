import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import * as z from 'zod/v4';
import {
  allTests,
  apiRoot,
  appRoots,
  declaration,
  digest,
  owner,
  pricing,
  pricingTest,
  reactRoot,
  reactUi,
  requestTest,
  selector,
  writeFixture,
  type FixtureSize,
} from './fixtures.ts';
import { repeats, tasks, type Evidence, type Role, type Sample, type usageFile } from './report.ts';

const exec = promisify(execFile);
const item = z.object({ id: z.string().optional(), kind: z.string(), file: z.string().optional() });
const selection = z.object({
  target: z.object({ id: z.literal(selector), file: z.literal(declaration) }),
  owner: z.literal(owner),
});
const roots = z.object({ apps: z.array(z.object({ root: z.enum(appRoots) })) });
const finding = z.object({ code: z.string() });
const sourceFinding = finding.extend({ file: z.string(), line: z.number().int().positive() });
const request = 'request/' + requestTest + '#1';
const testFile = z.enum(allTests);
const checkName = 'srijika_project_checks';
const combinedName = 'srijika_check_code_project';
const compactArgs = ['context', selector, '--compact', '--tokens', '500'];

interface Binaries {
  cli: string;
  mcp: string;
}
type Usage = z.infer<typeof usageFile>;

function json(text: string): unknown {
  return JSON.parse(text) as unknown;
}

function size(value: unknown) {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

async function inspectFiles(root: string, directory = root): Promise<[string, string, number][]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: [string, string, number][] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await inspectFiles(root, path)));
    } else {
      assert(entry.isFile(), 'Unexpected non-file in benchmark directory.');
      const content = await readFile(path);
      files.push([relative(root, path).replaceAll('\\', '/'), digest(content), content.length]);
    }
  }
  return files.sort(([a], [b]) => (a < b ? -1 : 1));
}

function total(files: Awaited<ReturnType<typeof inspectFiles>>) {
  return files.reduce((bytes, file) => bytes + file[2], 0);
}

async function measure<T>(run: (repeated: boolean) => Promise<{ value: T; sample: Sample }>) {
  const cold = await run(false);
  const repeat: Sample[] = [];
  for (let index = 0; index < repeats; index++) {
    const next = await run(true);
    assert.deepEqual(next.value, cold.value, 'Required evidence changed on a repeated sample.');
    repeat.push(next.sample);
  }
  return { value: cold.value, timing: { cold: cold.sample, repeat } };
}

export async function collectFixture(
  work: string,
  fixtureSize: FixtureSize,
  bins: Binaries,
  role: Role,
  usage: Usage,
) {
  const project = join(work, fixtureSize, 'project');
  const cache = join(work, fixtureSize, 'cache');
  const state = join(work, fixtureSize, 'state');
  const home = join(work, fixtureSize, 'home');
  await Promise.all([cache, state, home].map((path) => mkdir(path, { recursive: true })));
  const fixture = await writeFixture(project, fixtureSize);
  const before = await inspectFiles(project);
  const api = join(project, apiRoot);
  const react = join(project, reactRoot);
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: home,
    XDG_CACHE_HOME: cache,
    XDG_STATE_HOME: state,
    TZ: 'UTC',
    LANG: 'C',
    LC_ALL: 'C',
    PATH: dirname(process.execPath),
  };
  for (const key of ['SYSTEMROOT', 'SYSTEMDRIVE'] as const) {
    const value = process.env[key];
    if (value) env[key] = value;
  }

  async function command(cwd: string, args: string[]) {
    const start = performance.now();
    const run = await exec(process.execPath, args, {
      cwd,
      env,
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
    }).then(
      (completed) => ({ ...completed, code: 0 }),
      (error: unknown) => {
        const result = z
          .object({ code: z.literal(1), stdout: z.string(), stderr: z.string() })
          .safeParse(error);
        if (!result.success) throw error;
        return result.data;
      },
    );
    const ms = performance.now() - start;
    const stdout = run.stdout.replace(/\r?\n$/u, '');
    return { ...run, stdout, sample: { ms, bytes: Buffer.byteLength(stdout, 'utf8'), reads: 1 } };
  }

  const cli = (cwd: string, ...args: string[]) => command(cwd, [bins.cli, ...args]);

  async function connect<T>(root: string, args: string[], work: (client: Client) => Promise<T>) {
    const client = new Client({ name: 'srijika-release-workload', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bins.mcp, '--project', root, ...args],
      cwd: root,
      env,
      stderr: 'pipe',
    });
    try {
      await client.connect(transport, { timeout: 30_000 });
      return await work(client);
    } finally {
      await client.close();
    }
  }

  async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
    const start = performance.now();
    const response = await client.callTool({ name, arguments: args }, undefined, {
      timeout: 30_000,
    });
    const ms = performance.now() - start;
    const payload = z.object({ result: z.unknown() }).parse(response.structuredContent);
    assert(!response.isError, 'MCP tool failed: ' + name);
    return { sample: { bytes: size(response), ms, reads: 1 }, result: payload.result };
  }

  function checkedPlan<T>(decoder: z.ZodType<T>, stdout: string, code: number) {
    assert.equal(code, 0, 'Expected verification command to succeed.');
    return decoder.parse(json(stdout));
  }

  async function backend(broken: boolean) {
    const args = ['backend', 'check', '--json'];
    if (role === 'candidate') args.push('--summary');
    const run = await cli(api, ...args);
    assert.equal(run.code, broken ? 1 : 0, 'Backend check exited unexpectedly.');
    const body = json(run.stdout);
    const diagnosticsOnly = z.object({ diagnostics: z.array(sourceFinding) });
    const parsed =
      role === 'baseline'
        ? diagnosticsOnly
            .extend({
              model: z.object({ resources: z.array(z.unknown()) }).nullable(),
            })
            .parse(body)
        : diagnosticsOnly
            .extend({
              version: z.literal(1),
              status: z.literal(broken ? 'failed' : 'passed'),
              resourceCount: z.number().int().nullable(),
              diagnosticCount: z.number().int(),
              truncated: z.literal(false),
            })
            .parse(body);
    const resources =
      'model' in parsed ? (parsed.model?.resources.length ?? null) : parsed.resourceCount;
    const diagnostics = parsed.diagnostics;
    if ('diagnosticCount' in parsed) assert.equal(parsed.diagnosticCount, diagnostics.length);
    assert.equal(resources, broken ? null : fixture.resources);
    assert.equal(diagnostics.length, broken ? 1 : 0);
    return { value: { resources, diagnostics, exit: run.code }, sample: run.sample };
  }

  const backendClean = await measure(() => backend(false));
  const declarationPath = join(api, declaration);
  const validSource = await readFile(declarationPath, 'utf8');
  await writeFile(declarationPath, validSource.replace("'integer'", "'invalid'"));
  const backendBroken = await measure(() => backend(true)).finally(() =>
    writeFile(declarationPath, validSource),
  );
  const brokenFinding = backendBroken.value.diagnostics[0]!;

  const reactChecks = await connect(
    react,
    ['--profile', 'discover', '--groups', 'code'],
    async (client) => {
      const serverVersion = client.getServerVersion()?.version;
      assert(serverVersion, 'Missing MCP server version.');
      const list = async () => (await client.listTools()).tools;
      const startup = await list();
      assert(startup.some(({ name }) => name === checkName));
      assert(!startup.some(({ name }) => name === combinedName));
      async function loadCode() {
        const loaded = await client.callTool({
          name: 'srijika_load_tools',
          arguments: { group: 'code' },
        });
        assert(!loaded.isError, 'Code group did not load.');
        const expanded = await list();
        assert(expanded.some(({ name }) => name === combinedName));
        return { count: expanded.length, bytes: size(expanded) };
      }
      const issues = z.object({ items: z.array(finding) });
      const combined = z.object({
        diagnostics: z.array(finding),
        strictPassed: z.literal(false),
        passed: z.literal(false),
        srijikaUi: z.object({ diagnostics: z.array(finding) }),
      });
      let schemasAfterCodeLoad = role === 'baseline' ? await loadCode() : undefined;
      const routine = await measure(async () => {
        const run =
          role === 'baseline'
            ? await call(client, combinedName)
            : await call(client, checkName, { profile: 'code' });
        const findings =
          role === 'baseline'
            ? combined.parse(run.result).diagnostics
            : issues.extend({ blocked: z.literal(false) }).parse(run.result).items;
        assert.deepEqual(findings, [], 'Visual-only expression failed the code scope.');
        return { value: findings.length, sample: run.sample };
      });
      schemasAfterCodeLoad ??= await loadCode();
      const strict = combined.parse((await call(client, combinedName)).result);
      assert.deepEqual(
        strict.srijikaUi.diagnostics.map(({ code }) => code),
        ['SRIJIKA2003'],
      );
      const sourcePath = join(react, reactUi);
      const clean = await readFile(sourcePath, 'utf8');
      await writeFile(sourcePath, "import './Home.connector';\n" + clean);
      try {
        const ownership = issues.parse((await call(client, checkName, { profile: 'code' })).result);
        assert(
          ownership.items.some(({ code }) => code === 'SRIJIKA4101'),
          'Missing ownership failure.',
        );
      } finally {
        await writeFile(sourcePath, clean);
      }
      return {
        serverVersion,
        timing: routine.timing,
        schemas: {
          startup: { count: startup.length, bytes: size(startup) },
          afterCodeLoad: schemasAfterCodeLoad,
        },
        evidence: {
          routinePassed: role === 'candidate',
          codeErrors: routine.value,
          visualCode: strict.srijikaUi.diagnostics[0]!.code,
          ownershipCode: 'SRIJIKA4101',
        },
      };
    },
  );

  const taskBrief = await connect(api, ['--profile', 'context'], (client) =>
    measure(async () => {
      const page = selection.extend({
        verification: z.enum(['selected', 'full-suite']),
        revision: z.string(),
        offset: z.number().int().nonnegative(),
        nextOffset: z.number().int().positive().nullable(),
        items: z.array(item),
        tests: z.number().int().nonnegative(),
      });
      const refs: z.infer<typeof item>[] = [];
      let first: z.infer<typeof page> | undefined;
      let offset = 0;
      const sample = { bytes: 0, ms: 0, reads: 0 };
      do {
        const callResult = await call(client, 'srijika_task', {
          selector,
          tokens: 600,
          ...(first ? { offset, revision: first.revision } : {}),
        });
        const current = page.parse(callResult.result);
        first ??= current;
        assert.equal(current.offset, offset);
        assert.equal(current.revision, first.revision);
        assert.equal(current.verification, first.verification);
        refs.push(...current.items);
        sample.bytes += callResult.sample.bytes;
        sample.ms += callResult.sample.ms;
        sample.reads += 1;
        assert(sample.reads < 16, 'Task exceeded the expected page count.');
        if (current.nextOffset !== null) assert(current.nextOffset > offset);
        offset = current.nextOffset ?? 0;
      } while (offset > 0);
      assert(
        refs.some((ref) => ref.file === pricing),
        'Task lost the pricing implementation.',
      );
      const nearbyContract = refs.find(({ id }) => id === 'menu/contract/list')?.id;
      assert(nearbyContract, 'Task omitted the affected contract.');
      const tests = refs
        .filter(({ kind }) => kind === 'test')
        .map(({ file }) => testFile.parse(file))
        .sort();
      assert.equal(tests.length, first.tests, 'Task omitted required tests.');
      return {
        value: {
          target: first.target.id,
          owner: first.owner,
          declaration: first.target.file,
          nearbyContract,
          tests,
          verification: first.verification,
        },
        sample,
      };
    }),
  );

  const contextDisk = await measure(async (repeated) => {
    const run = await cli(api, ...compactArgs, '--cache', 'disk', '--stats');
    const context = checkedPlan(
      selection.extend({
        items: z.array(item),
        tests: z.array(z.string()),
      }),
      run.stdout,
      run.code,
    );
    assert(
      context.items.some(({ file }) => file === pricing),
      'Context lost required pricing evidence.',
    );
    assert(context.tests.includes('file/' + pricingTest), 'Context lost the pricing test.');
    assert(run.sample.bytes <= 1500, 'Context exceeded its serialized budget.');
    const cacheStats = run.stderr.split('\n').find((line) => line.startsWith('{"mode"'));
    assert(cacheStats, 'Missing cache counters.');
    const { reused } = z.object({ reused: z.number().int().nonnegative() }).parse(json(cacheStats));
    assert.equal(reused > 0, repeated, 'Expected graph cache reuse on repeated disk reads.');
    return { value: { target: context.target, owner: context.owner }, sample: run.sample };
  });

  async function discover() {
    const run = await cli(project, 'workspace', 'discover', '--json');
    const report = checkedPlan(roots, run.stdout, run.code);
    return { value: report.apps.map(({ root }) => root).sort(), sample: run.sample };
  }
  async function mcpDiscover() {
    return connect(project, ['--profile', 'context'], async (client) => {
      const answer = await client.callTool({ name: 'srijika_workspace_discover', arguments: {} });
      assert(!answer.isError, 'MCP could not discover the workspace.');
      return roots
        .parse(answer.structuredContent)
        .apps.map(({ root }) => root)
        .sort();
    });
  }
  const discovery = await measure(discover);
  assert.deepEqual(
    await mcpDiscover(),
    discovery.value,
    'CLI and MCP discovery differ before setup.',
  );

  const affectedPlan = await measure(async () => {
    const run = await cli(api, 'affected-tests', selector, '--json');
    const plan = z
      .object({
        mode: z.enum(['selected', 'fallback']),
        tests: z.array(z.object({ file: testFile })),
        warnings: z.array(z.string()),
        execution: z.null(),
      })
      .parse(json(run.stdout));
    return {
      value: {
        mode: plan.mode,
        planExit: run.code,
        selected: plan.tests.map(({ file }) => file).sort(),
        warningWithSource: plan.warnings.some((message) =>
          message.includes('test/request.test.mjs:12:'),
        ),
      },
      sample: run.sample,
    };
  });

  async function runTests(files: readonly string[]) {
    const run = await command(api, ['--test', '--test-reporter=tap', ...files]);
    assert.equal(run.code, 0, 'Fixture test suite failed.');
    const metrics = new Map(
      Array.from(
        run.stdout.matchAll(/^# (tests|pass|fail|cancelled|skipped|todo) ([0-9]+)$/gm),
        ([, key, value]) => [key, Number(value)],
      ),
    );
    assert.equal(metrics.get('tests'), files.length, 'A fixture test was skipped or not found.');
    assert.equal(metrics.get('pass'), files.length, 'Missing successful fixture tests.');
    for (const key of ['fail', 'cancelled', 'skipped', 'todo']) assert.equal(metrics.get(key), 0);
    return { value: { passed: files.length, skipped: 0 }, sample: run.sample };
  }
  const testSelection =
    affectedPlan.value.mode === 'selected' ? affectedPlan.value.selected : allTests;
  const plannedTests = await measure(() => runTests(testSelection));
  const fullTests = await measure(() => runTests(allTests));

  const graph = await cli(api, 'context', '--graph');
  const edges = checkedPlan(
    z.object({
      edges: z.array(
        z.object({
          from: z.string(),
          to: z.string(),
          location: z.object({
            file: z.string(),
            line: z.number().int().positive(),
            column: z.number().int().positive(),
          }),
        }),
      ),
    }),
    graph.stdout,
    graph.code,
  ).edges;
  function edge(from: string, to: string) {
    const match = edges.find((candidate) => candidate.from === from && candidate.to === to);
    assert(match, 'Missing required graph edge ' + from + ' → ' + to);
    return { from, to, ...match.location };
  }

  async function cliFocus(cwd: string, args: string[] = []) {
    const run = await cli(cwd, ...compactArgs, ...args);
    if (run.code === 1) {
      assert.match(run.stderr, /Select the service workspace root|Invalid app selection/i);
      return null;
    }
    return checkedPlan(selection, run.stdout, run.code).target.id;
  }
  const directBefore = await cliFocus(api);
  const parentBefore = await cliFocus(project, ['--app', 'api']);
  async function mcpFocus() {
    return connect(api, ['--profile', 'context'], async (client) => {
      const response = await client.callTool({
        name: 'srijika_context',
        arguments: { selector, compact: true, tokens: 500 },
      });
      if (response.isError) return null;
      return selection.parse(
        z.object({ result: z.unknown() }).parse(response.structuredContent).result,
      ).target.id;
    });
  }
  const mcpBefore = await mcpFocus();

  const afterReads = await inspectFiles(project);
  assert.deepEqual(afterReads, before, 'A read or restored check changed fixture sources.');
  const cacheBytes = total(await inspectFiles(cache));
  const stateBytes = total(await inspectFiles(state));
  const initialized = await cli(project, 'workspace', 'init', '--json');
  if (initialized.code === 1) {
    const blocked = z
      .object({
        blocked: z.literal(true),
        omittedRoots: z.array(z.object({ root: z.string() })),
        created: z.array(z.string()).length(0),
        guidance: z.string().min(1),
      })
      .parse(json(initialized.stdout));
    assert(blocked.omittedRoots.some(({ root }) => root === apiRoot));
  }
  const afterSetup = await inspectFiles(project);
  const originalPaths = new Set(before.map(([file]) => file));
  assert.deepEqual(
    afterSetup.filter(([file]) => originalPaths.has(file)),
    before,
  );
  const afterDiscovery = await discover();
  assert.deepEqual(
    await mcpDiscover(),
    afterDiscovery.value,
    'CLI and MCP discovery differ after setup.',
  );

  const samples = {
    backendClean: backendClean.timing,
    backendBroken: backendBroken.timing,
    reactRoutine: reactChecks.timing,
    taskBrief: taskBrief.timing,
    contextDisk: contextDisk.timing,
    discover: discovery.timing,
    affectedPlan: affectedPlan.timing,
    plannedTests: plannedTests.timing,
    fullTests: fullTests.timing,
  };
  const clientUsage = Object.fromEntries(
    tasks.map((task) => [task, usage[fixtureSize]?.[task] ?? null]),
  );
  return {
    mcpVersion: reactChecks.serverVersion,
    evidence: {
      fixture,
      samples,
      clientUsage,
      schemas: reactChecks.schemas,
      disk: {
        sourceBefore: total(before),
        sourceAfterReads: total(afterReads),
        sourceAfterSetup: total(afterSetup),
        cacheAfterReads: cacheBytes,
        stateAfterReads: stateBytes,
        originalsPreserved: true,
      },
      backend: {
        resources: backendClean.value.resources,
        cleanDiagnostics: backendClean.value.diagnostics.length,
        brokenDiagnostics: backendBroken.value.diagnostics.length,
        brokenExit: backendBroken.value.exit,
        brokenCode: brokenFinding.code,
        brokenFile: brokenFinding.file,
        brokenLine: brokenFinding.line,
      },
      react: reactChecks.evidence,
      task: {
        ...taskBrief.value,
        fieldEdge: edge(selector, 'menu'),
        pricingEdge: edge('file/' + pricingTest, 'file/' + pricing),
        requestEdge: edge('file/' + requestTest, request),
        requestDestination: edge(
          request,
          affectedPlan.value.mode === 'selected' ? 'menu/contract/list' : 'uncertain/' + request,
        ),
      },
      tests: {
        ...affectedPlan.value,
        executed: testSelection,
        plannedPassed: plannedTests.value.passed,
        fullPassed: fullTests.value.passed,
        skipped: fullTests.value.skipped,
      },
      discovery: {
        before: discovery.value,
        after: afterDiscovery.value,
        initExit: initialized.code,
        filesAdded: afterSetup.length - before.length,
        directBefore,
        parentBefore,
        mcpBefore,
        directAfter: await cliFocus(api),
        parentAfter: await cliFocus(project, ['--app', 'api']),
        mcpAfter: await mcpFocus(),
      },
    } satisfies Record<keyof Evidence, unknown>,
  };
}
