import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { languageDiagnostics } from '../src/workspace-language.js';

it('checks resolved dashboard imports while keeping public client packages available', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'workspace-boundary-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const dashboard = join(root, 'apps/seller');
  const api = join(root, 'apps/api');
  const clients = join(root, 'packages/api-client');
  for (const path of [dashboard, api, clients]) await mkdir(path, { recursive: true });
  await writeFile(
    join(dashboard, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
        target: 'ES2023',
        module: 'esnext',
        moduleResolution: 'bundler',
        types: [],
        skipLibCheck: true,
        paths: {
          '@private/*': ['../api/*'],
          '@workspace/api-client': ['../../packages/api-client/client.ts'],
        },
      },
      include: ['page.ts'],
    }),
  );
  await writeFile(join(api, 'private.ts'), 'export const amount = 42;');
  await writeFile(join(clients, 'client.ts'), 'export const list = () => [];');
  const page = join(dashboard, 'page.ts');
  await writeFile(page, "export {list} from '@workspace/api-client';");
  const check = () => languageDiagnostics(dashboard, 'typescript');
  expect(await check()).toEqual([]);
  await writeFile(page, "export {amount} from '@private/private';");
  expect((await check()).join(' ')).toMatch(/api\/private.ts.*workspace package/);
});
