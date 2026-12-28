import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'library-commands-')));
  roots.push(root);
  const owner = join(root, 'src/features/map');
  await mkdir(owner, { recursive: true });
  await writeFile(join(root, 'package.json'), '{}');
  await writeFile(
    join(root, 'srijika.config.json'),
    JSON.stringify({ sourceOfTruth: 'tsx', entry: 'src/features/map/Map.ui.tsx' }),
  );
  await writeFile(
    join(owner, 'Map.ui.tsx'),
    [
      "import { Layer as Floor, type Props } from '@example/sdk/react';",
      "import { Zoom } from '@example/sdk/react/internal';",
      "import { Camera } from '@example/sdk-camera';",
      "export function MapUI(){ return <Floor token='sensitive-value'/>; }",
    ].join('\n'),
  );
  await writeFile(join(owner, 'Map.connector.tsx'), "export {MapUI as Map} from './Map.ui';");
  await writeFile(
    join(root, 'map.test.ts'),
    "import {Map} from './src/features/map/Map.connector';",
  );
  return root;
}

it('runs graph, impact and compact context with exact package subpaths', async () => {
  const root = await project();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  async function run(...args: string[]) {
    expect(await runSrijikaCli(['library', ...args])).toBe(0);
    const message = String(log.mock.calls.at(-1)?.[0]);
    expect(message).not.toMatch(/sensitive-value|Camera/);
    return message;
  }
  const selected = ['--package', '@example/sdk/react', '--json'];
  const graph = await run('graph', root, ...selected);
  expect(JSON.parse(graph)).toMatchObject({
    references: [
      { exportName: 'Layer', localName: 'Floor' },
      { exportName: 'Props', typeOnly: true },
    ],
  });
  expect(graph).not.toContain('Zoom');
  expect(await run('graph', root, '--package=@example/sdk', '--json')).toContain('Zoom');
  const impact = await run('impact', root, ...selected);
  expect(JSON.parse(impact)).toMatchObject({ tests: ['map.test.ts'], typeCheck: 'not-run' });
  const compact = await run('context', root, ...selected, '--tokens', '300');
  expect(JSON.parse(compact)).toMatchObject({
    omitted: { imports: 0, dependents: 0 },
    budget: { tokens: 300, estimatedTokens: Math.ceil((Buffer.byteLength(compact) + 1) / 3) },
  });
  expect(Buffer.byteLength(compact) + 1).toBeLessThanOrEqual(900);
  expect(await run('impact', root, '--package', '@example/sdk')).toContain('map.test.ts');
  await expect(
    runSrijikaCli(['library', 'context', root, ...selected, '--tokens', '2']),
  ).rejects.toThrow(/Minimum .*Recommended --tokens/);
});

it.each([
  ['impact'],
  ['graph', '--tokens', '100'],
  ['graph', '--json=false'],
  ['context', '--package', 'pkg', '--tokens', '0.3'],
  ['context', '--package', 'pkg', '--package', 'pkg2'],
  ['impact', '--package', 'https://invalid.example/'],
  ['types', '--package', 'pkg'],
  ['graph', 'first', 'second'],
  ['push'],
])('rejects malformed library arguments for %s', async (...args) => {
  await expect(runSrijikaCli(['library', ...args])).rejects.toThrow(
    /option|package|--tokens|--json|Use library/,
  );
});
