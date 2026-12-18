import { randomBytes } from 'node:crypto';
import { cp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeBackend } from '../../src/backend/database.js';
import { applyBackendGeneration, planBackendGeneration } from '../../src/backend/generation.js';
import { planBackendMigration } from '../../src/backend/migrations.js';
import { pythonGenerator } from '../../src/backend/python-generator.js';
import { orders } from './isolated-build.js';
import type { Host } from './hosts.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const examples = join(root, 'examples');
const access = join(root, 'packages/cli/starters/python/access.py');
const scripts = join(examples, 'backend-bench/python');

export type Profile = 'asgi' | 'wsgi' | 'direct' | 'sales' | 'transform';
async function generate(folder: string) {
  const plan = await planBackendGeneration(folder, pythonGenerator);
  await applyBackendGeneration(folder, plan.planId, pythonGenerator);
}
export async function projects(work: string, python: string) {
  const api = join(work, 'api'),
    worker = join(work, 'worker');
  await Promise.all([
    cp(join(examples, 'python-operations'), api, { recursive: true }),
    cp(join(examples, 'python-gateway'), worker, { recursive: true }),
    writeFile(join(work, 'orders.json'), JSON.stringify(orders), { flag: 'wx' }),
  ]);
  await cp(access, join(api, 'src/shared/access/access.py'));
  await initializeBackend(api, 'postgres');
  await Promise.all([generate(api), generate(worker)]);
  await planBackendMigration(api, { target: 'python' });
  const auth = {
    token: randomBytes(24).toString('hex'),
    readerToken: randomBytes(24).toString('hex'),
  };
  function host(profile: Profile, level: number, url: string): Host {
    const base = { binary: python, env: { PATH: '' } };
    if (profile === 'transform' || profile === 'sales')
      return {
        ...base,
        cwd: profile === 'sales' ? worker : work,
        args: ['-I', '-B', '-S', join(scripts, profile + '.py')],
      };
    return {
      ...base,
      cwd: api,
      args: ['-I', '-B', join(scripts, 'api.py'), profile, String(level)],
      env: {
        PATH: '',
        DATABASE_URL: url,
        ORDERS_EDIT_TOKEN: auth.token,
        ORDERS_READ_TOKEN: auth.readerToken,
      },
    };
  }
  return { api, host, auth };
}
