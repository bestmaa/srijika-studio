import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { inspectBackend } from '../src/backend/compiler.js';
import { createBackendHttpApp, loadRuntimeBindings } from '../src/backend/http.js';
import { verifyIdentity } from './identity-contract.js';
import { alignOrders, localIdentity, withPythonIdentity } from './python-identity.js';
import { openAdmin } from './python-identity-browser.js';
import { generatePythonOrders } from './python-orders.js';
import { host, workspace } from './rust-identity.js';
import { withPostgres } from './rust-postgres.js';

const python = process.env['SRIJIKA_TEST_PYTHON'];
const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const unix = process.platform !== 'win32';

it.runIf(unix && python && bin)(
  'shares first setup, sessions, resets, revocation, recovery and audit with TypeScript',
  async () => {
    const project = await generatePythonOrders();
    await withPostgres(project.root, bin!, async ({ admin, url, runtime }) => {
      const api = await workspace(project.root, admin, url, undefined, (api) =>
        alignOrders(project.root, api),
      );
      try {
        vi.stubEnv('DATABASE_URL', runtime);
        vi.stubEnv('SRIJIKA_ADMIN_ENABLED', 'true');
        vi.stubEnv('SRIJIKA_LOCAL_HTTP', undefined);
        vi.stubEnv('SRIJIKA_ORIGIN', undefined);
        const bindings = await loadRuntimeBindings(api);
        const model = (await inspectBackend(api)).model!;
        const service = await createBackendHttpApp(api, model, bindings);
        try {
          const reference = host('http://localhost', async (input, init) =>
            service.app.fetch(new Request(input, init)),
          );
          await withPythonIdentity(
            project,
            api,
            runtime,
            async ({ origin, off, custom, direct }) => {
              await verifyIdentity({
                admin,
                ts: reference,
                native: host(origin),
                disabled: host(off),
                external: host(custom),
                setupPath: join(api, '.srijika/owner-setup.txt'),
                reader: 'demo',
                verifyLinks: true,
                direct: (run) => run(direct),
              });
            },
          );
        } finally {
          await service.close();
        }
      } finally {
        vi.unstubAllEnvs();
      }
    });
  },
  90000,
);

it.runIf(unix && python)(
  'reopens SQLite with the same login, validates existing grants and fences duplicate cookies',
  async () => {
    const project = await localIdentity();
    const account = { username: 'store.owner', password: randomUUID() };
    const proof = join(project.root, '.srijika/owner-setup.txt');
    let cookie = '';
    await withPythonIdentity(project, project.root, undefined, async ({ origin, direct }) => {
      const first = host(origin);
      await first('status', 200);
      const setup = (await readFile(proof, 'utf8')).trim();
      await first('bootstrap', 200, { body: { ...account, setup } });
      cookie = (await first('sign-in', 200, { body: account })).cookie;
      const separated = 'other=value;\t' + cookie;
      await first('me', 200, { cookie: separated });
      await first('/api/orders', 200, { cookie: separated });
      await first('me', 401, { cookie: cookie + '; ' + cookie });
      await first('/api/orders', 403, { cookie: separated + '; ' + cookie });
      await first('/api/orders', 403, {
        cookie,
        body: { note: 'declined' },
        headers: { origin: 'https://other.invalid' },
      });
      expect(
        (
          await direct(
            '',
            'POST',
            '/api/orders',
            { note: 'declined' },
            cookie,
            'https://other.invalid',
          )
        ).status,
      ).toBe(403);
      await first('/api/orders', 201, { cookie, body: { note: 'Lunch' } });
    });
    await withPythonIdentity(project, project.root, undefined, async ({ origin, off }) => {
      const app = host(origin);
      await app('me', 200, { cookie });
      const rows = (await app('/api/orders', 200, { cookie })).body;
      expect(rows).toMatchObject({ data: [{ note: 'Lunch' }] });
      await host(off)('sign-out', 200, { cookie, body: {} });
      await app('me', 401, { cookie });
    });
  },
  30000,
);

it.runIf(unix && python && process.env['SRIJIKA_TEST_PYTHON_BROWSER'] === '1')(
  'creates the first owner and signs in through the static admin in Chromium',
  async () => {
    const project = await localIdentity();
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    try {
      await withPythonIdentity(project, project.root, undefined, async ({ origin }) => {
        const page = await browser.newPage();
        await openAdmin(page, origin, project.root);
        const cookie = (await page.context().cookies()).find((v) => v.name === 'sj_session');
        expect(Boolean(cookie?.httpOnly && cookie.secure && cookie.sameSite === 'Strict')).toBe(
          true,
        );
        await page.getByRole('button', { name: 'Sign out', exact: true }).click();
        await page.getByLabel('Password', { exact: true }).waitFor();
        expect((await page.context().cookies()).some((v) => v.name === 'sj_session')).toBe(false);
      });
    } finally {
      await browser.close();
    }
  },
  40000,
);

it.runIf(unix && python)(
  'protects direct and ASGI operations with bound async policies and cancelled setup',
  async () => {
    const { root, output } = await localIdentity();
    const file = fileURLToPath(
      new URL('../../../tests/fixtures/backend/python-identity/asgi_check.py', import.meta.url),
    );
    const boot =
      'import runpy,sys;sys.path[:0]=sys.argv[2:];runpy.run_path(sys.argv[1],run_name="__main__")';
    await promisify(execFile)(
      python!,
      ['-I', '-S', '-B', '-c', boot, file, output, join(root, 'src')],
      { cwd: root, env: {}, timeout: 15000 },
    );
  },
  25000,
);
