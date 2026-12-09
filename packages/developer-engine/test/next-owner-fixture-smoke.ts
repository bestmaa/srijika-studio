import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect } from 'vitest';
import { collectSrijikaTestEvidence, synchronizeSrijikaNextTests } from '../src/index.js';

export async function verifyRequiredNextFixtures(root: string) {
  for (const name of ['Confirm', 'Missing']) {
    const dir = join(root, 'src/shared/ui', name.toLowerCase());
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, name + '.ui.tsx'),
      `'use client';
export function ${name}UI({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  return <button onClick={onConfirm}>{label}</button>;
}
`,
    );
  }
  const tests = join(root, 'tests/srijika-next');
  await writeFile(
    join(tests, 'owner-client-fixtures.ts'),
    `import type { OwnerFixtures } from './owner-fixture-types.generated';
export const clientFixtures: OwnerFixtures = {
  'shared-ui:confirm': { label: 'Confirm order', onConfirm: () => { document.title = 'Confirmed'; } },
};
`,
  );
  await writeFile(
    join(tests, 'owner-fixtures.ts'),
    `import { basename } from 'node:path';
export const ownerFixtures = { 'feature:home': { label: basename('/order/Home') } };
`,
  );
  const synced = await synchronizeSrijikaNextTests({ project: root });
  expect(synced.write?.preserved).toContain('tests/srijika-next/owner-fixtures.ts');
  expect(synced.write?.preserved).toContain('tests/srijika-next/owner-client-fixtures.ts');
  const interaction = 'fixture-interaction.spec.ts';
  await writeFile(
    join(tests, 'owners', interaction),
    `import { expect, test } from '@playwright/test';
test('uses a client-owned callback fixture', async ({ page }) => {
  await page.goto('/?owner=shared-ui%3Aconfirm');
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page).toHaveTitle('Confirmed');
});
`,
  );
  const run = promisify(execFile);
  await run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit'], {
    cwd: root,
  });
  await run(
    process.execPath,
    [
      join(root, 'node_modules/@playwright/test/cli.js'),
      'test',
      '--config',
      'tests/srijika-next/playwright.config.ts',
      '--workers=1',
      '--update-snapshots=all',
      'shared-ui--confirm.spec.ts',
      'shared-ui--missing.spec.ts',
      interaction,
    ],
    { cwd: root },
  );
  const { manifest } = await collectSrijikaTestEvidence({
    project: root,
    framework: 'next-app-router',
  });
  const a11y = (id: string) =>
    manifest.owners
      .find((o) => o.ownerId === id)
      ?.requirements.find((r) => r.requirementId === id + ':accessibility')?.status;
  expect(a11y('shared-ui:confirm')).toBe('passed');
  expect(a11y('shared-ui:missing')).toBe('not-run');
}
