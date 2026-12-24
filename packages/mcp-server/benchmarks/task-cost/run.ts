import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { cpus, release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import * as z from 'zod/v4';

import { collectFixture } from './collect.ts';
import { digest } from './fixtures.ts';
import { compareReports, repeats, roles, usageFile, validateReport, version } from './report.ts';

async function readJson(file: string | URL): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8')) as unknown;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      cli: { type: 'string' },
      mcp: { type: 'string' },
      role: { type: 'string' },
      revision: { type: 'string' },
      usage: { type: 'string' },
    },
  });
  if (positionals[0] === 'compare') {
    const [, baseline, candidate, ...rest] = positionals;
    assert(
      baseline && candidate && !rest.length && !Object.keys(values).length,
      'Use compare <baseline.json> <candidate.json>.',
    );
    const [previous, next] = await Promise.all([readJson(baseline), readJson(candidate)]);
    return compareReports(previous, next);
  }
  assert.deepEqual(
    positionals,
    ['collect'],
    'Use collect --cli <entry> --mcp <entry> --role baseline|candidate --revision <git hash>.',
  );
  assert(values.cli && values.mcp && values.revision, 'Specify CLI, MCP and source revision.');
  const role = z.enum(roles).parse(values.role);
  const revision = z
    .string()
    .regex(/^[0-9a-f]{7,40}$/)
    .parse(values.revision);
  const bins = { cli: resolve(values.cli), mcp: resolve(values.mcp) };
  const [cliEntry, mcpEntry, clientPackage] = await Promise.all([
    readFile(bins.cli),
    readFile(bins.mcp),
    readJson(new URL('../../../../package.json', import.meta.url)),
  ]);
  const { devDependencies } = z
    .object({
      devDependencies: z.object({ '@modelcontextprotocol/sdk': version }),
    })
    .parse(clientPackage);
  const cliVersion = version.parse(
    execFileSync(process.execPath, [bins.cli, '--version'], {
      encoding: 'utf8',
      timeout: 10_000,
    }).trim(),
  );
  const usage = values.usage ? usageFile.parse(await readJson(values.usage)) : {};
  const tempRoot = await realpath(tmpdir());
  const work = await mkdtemp(join(tempRoot, 'srijika-task-cost-'));
  try {
    const small = await collectFixture(work, 'small', bins, role, usage);
    const large = await collectFixture(work, 'large', bins, role, usage);
    assert.equal(small.mcpVersion, large.mcpVersion, 'MCP executable changed between fixtures.');
    const processors = cpus();
    return validateReport({
      version: 1,
      role,
      environment: {
        node: process.version,
        sdk: devDependencies['@modelcontextprotocol/sdk'],
        platform: process.platform,
        architecture: process.arch,
        kernel: release(),
        cpu: processors[0]?.model ?? 'unknown',
        logicalCpus: processors.length,
        tempRootBytes: Buffer.byteLength(tempRoot, 'utf8'),
        repeatCount: repeats,
        locale: 'C',
        timezone: 'UTC',
      },
      build: {
        revision,
        cli: cliVersion,
        mcp: small.mcpVersion,
        cliDigest: digest(cliEntry),
        mcpDigest: digest(mcpEntry),
      },
      fixtures: { small: small.evidence, large: large.evidence },
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

main().then(
  (result) => console.log(JSON.stringify(result, null, 2)),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Workload comparison failed.');
    process.exitCode = 1;
  },
);
