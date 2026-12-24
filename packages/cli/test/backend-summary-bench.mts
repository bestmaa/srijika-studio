import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resourceCount, writeCatalog } from './backend-summary-fixture.mts';

const cli = fileURLToPath(new URL('../dist/cli.mjs', import.meta.url));
const root = await realpath(await mkdtemp(join(tmpdir(), 'check-catalog-')));
try {
  for (const broken of [false, true]) {
    await writeCatalog(root, broken);
    const timings = { full: [] as number[], summary: [] as number[] };
    for (let round = 0; round < 6; round++) {
      const modes = ['full', 'summary'] as const;
      for (const mode of round % 2 ? [...modes].reverse() : modes) {
        const args = [cli, 'backend', 'check', '--json'];
        if (mode === 'summary') args.push('--summary');
        const start = performance.now();
        const run = spawnSync(process.execPath, args, { cwd: root, maxBuffer: 4 * 1024 * 1024 });
        const ms = performance.now() - start;
        assert.equal(run.status, broken ? 1 : 0, run.stderr.toString());
        const text = run.stdout.toString().trimEnd();
        const data = JSON.parse(text) as {
          model?: { resources: unknown[] } | null;
          resourceCount?: number | null;
          status?: string;
          diagnostics: unknown[];
          diagnosticCount?: number;
        };
        assert.equal(
          mode === 'full' ? data.diagnostics.length : data.diagnosticCount,
          broken ? resourceCount : 0,
        );
        assert.equal(
          mode === 'full' ? (data.model?.resources.length ?? null) : data.resourceCount,
          broken ? null : resourceCount,
        );
        if (mode === 'summary') assert.equal(data.status, broken ? 'failed' : 'passed');
        const bytes = Buffer.byteLength(text);
        timings[mode].push(Math.round(ms));
        if (round === 5) {
          const [firstMs, ...repeats] = timings[mode];
          const medianMs = repeats.sort((a, b) => a - b)[2];
          console.log(
            JSON.stringify({
              broken,
              mode,
              bytes,
              estimatedTokens: Math.ceil(bytes / 3),
              firstMs,
              medianMs,
            }),
          );
        }
      }
    }
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
