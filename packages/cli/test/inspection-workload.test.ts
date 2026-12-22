import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir, cpus, release } from 'node:os';
import { it, expect } from 'vitest';
import {
  focusImpact,
  focusView,
  initializeBackend,
  loadProjectImpact,
  planAffectedTests,
  type ImpactCacheStats,
} from '@srijika/developer-engine';
import { writeMenu, field, pricing, testFile, editPrice } from './inspection-fixture.mts';

it('compares the same menu edit across full, short and repeated reads', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'menu-context-')));
  try {
    await initializeBackend(root, 'sqlite');
    await writeMenu(root);
    const runs: ImpactCacheStats[] = [];
    async function read(cache: 'off' | 'memory') {
      const start = performance.now();
      const { graph } = await loadProjectImpact(root, undefined, {
        cache,
        onStats: (stats) => runs.push(stats),
      });
      const compact = focusView(graph, field, { compact: true, tokens: 500 });
      const elapsed = performance.now() - start;
      return { graph, compact, elapsed };
    }
    const cold = await read('off');
    const first = await read('memory');
    expect(first.compact).toEqual(cold.compact);
    const warm: number[] = [];
    for (let i = 0; i < 7; i++) {
      const current = await read('memory');
      expect(current.compact).toEqual(cold.compact);
      warm.push(current.elapsed);
    }
    const { graph, compact } = cold;
    const legacy = focusImpact(graph, field, { rank: 'distance' });
    const detailed = focusImpact(graph, field);
    const short = focusImpact(graph, field, { limit: 5 });
    expect(short.items.map((hit) => hit.node.location.file)).toContain(pricing);
    expect(short.tests).toContain('file/' + testFile);
    expect(compact.tests).toContain('file/' + testFile);
    expect(legacy.items.slice(0, 5).map((hit) => hit.node.location.file)).not.toContain(pricing);
    expect(runs.at(-1)?.reused).toBeGreaterThan(0);
    const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
    expect(bytes(compact)).toBeLessThanOrEqual(1500);
    const previous = runs.at(-1);
    await editPrice(root, 2);
    const edit = await read('memory');
    const after = runs.at(-1);
    expect(edit.graph.revision).not.toBe(graph.revision);
    expect(edit.graph).toEqual((await read('off')).graph);
    const tests = planAffectedTests(edit.graph, [field]);
    expect(tests.mode).toBe('selected');
    expect(tests.tests.map((t) => t.file)).toEqual([testFile]);
    console.log(
      JSON.stringify({
        node: process.version,
        os: release(),
        cpu: cpus()[0]?.model,
        nodes: graph.nodes.length,
        edges: graph.edges.length,
        bytes: {
          graph: bytes(graph),
          legacy: bytes(legacy),
          detailed: bytes(detailed),
          compact: bytes(compact),
        },
        total: legacy.total,
        matched: compact.items.length,
        cold: cold.elapsed,
        warm,
        median: [...warm].sort((a, b) => a - b)[3],
        edit: edit.elapsed,
        reuse: previous?.reused,
        afterEdit: { reused: after?.reused, parsed: after?.parsed },
        selected: tests.tests.length,
        all: planAffectedTests(edit.graph, [], true).tests.length,
      }),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
