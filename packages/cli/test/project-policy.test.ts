import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';
import { browserFiles } from '../src/browser/templates.js';
import type { ProjectPolicyCheck } from '../src/project-policy.js';

const policy = { version: 2, profile: 'saas', tests: false, maxMeaningfulLines: 1 };

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'project-policy-'));
  vi.stubEnv('XDG_CACHE_HOME', join(root, '.cache'));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    log.mockRestore();
    error.mockRestore();
    await rm(root, { recursive: true, force: true });
  });
  async function save(file: string, source: string) {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source);
  }
  async function run(...args: string[]) {
    log.mockClear();
    error.mockClear();
    const status = await runSrijikaCli([...args, '--json']);
    expect(log).toHaveBeenCalledTimes(1);
    const text = String(log.mock.lastCall?.[0]);
    return { status, text, report: JSON.parse(text) as Record<string, unknown> };
  }
  async function react(app = '') {
    const path = (file: string) => (app ? app + '/' + file : file);
    await save(path('package.json'), '{"name":"sample","dependencies":{"vite":"8.0.0"}}');
    await save(
      path('srijika.config.json'),
      JSON.stringify({
        sourceOfTruth: 'tsx',
        entry: 'src/features/home/Home.ui.tsx',
      }),
    );
    await save(
      path('tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          exactOptionalPropertyTypes: true,
          noUncheckedIndexedAccess: true,
          types: [],
          lib: ['es5'],
          jsx: 'preserve',
        },
        include: ['src'],
      }),
    );
    await save(
      path('src/global.d.ts'),
      'declare namespace JSX { interface IntrinsicElements { main: { title: string } } }',
    );
    await save(
      path('src/features/home/Home.ui.tsx'),
      [
        'export interface HomeUIProps { title: string; }',
        'export function HomeUI(props: HomeUIProps) {',
        '  return <main title={props.title} />;',
        '}',
      ].join('\n'),
    );
    await save(
      path('src/features/home/Home.connector.tsx'),
      "import { HomeUI } from './Home.ui';\nexport function HomeConnector(){return <HomeUI title='Hello'/>;}\n",
    );
  }
  async function backend(app: string) {
    await save(
      app + '/src/features/orders/orders.resource.ts',
      `export default {
  id: 'orders',
  fields: { id: { type: 'uuid', primary: true } },
  operations: { list: { policy: 'reader' } }
} as const;`,
    );
  }
  return { root, save, run, react, backend };
}

it('keeps the unconfigured JSON shape and preserves architecture failures with valid and invalid policies', async () => {
  const { root, run, save, react } = await fixture();
  await react();
  const baseline = await run('check', root, '--code');
  expect(baseline).toMatchObject({
    status: 0,
    report: { architecture: { diagnostics: [] }, ui: null },
  });
  expect(Object.keys(baseline.report)).toEqual(['architecture', 'ui']);
  await save('srijika.rules.json', JSON.stringify(policy));
  const configured = await run('check', root, '--code');
  expect(configured).toMatchObject({
    status: 1,
    report: {
      architecture: { diagnostics: [] },
      productPolicy: { status: 'failed' },
    },
  });
  const findings = (configured.report['productPolicy'] as ProjectPolicyCheck).diagnostics;
  expect(findings).toContainEqual({
    code: 'product/line-limit',
    file: 'src/features/home/Home.ui.tsx',
    line: 2,
    column: 1,
    message: 'File exceeds 1 meaningful line.',
    remediation: 'Extract a smaller module inside this owner.',
  });
  const uiFile = 'src/features/home/Home.ui.tsx';
  const ui = await readFile(join(root, uiFile), 'utf8');
  await save(uiFile, "import './home.logic';\n" + ui);
  await save('src/features/home/home.logic.ts', 'export {};');
  await save('srijika.rules.json', '{"version":2,"profile":"unknown"}');
  const invalid = await run('check', root, '--code');
  expect(invalid).toMatchObject({
    status: 1,
    report: {
      productPolicy: {
        status: 'failed',
        diagnostics: [
          expect.objectContaining({
            code: 'product/config',
            file: 'srijika.rules.json',
            line: 1,
            column: 1,
          }),
        ],
      },
    },
  });
  expect(invalid.text).toContain('SRIJIKA-ARCH-UI-RUNTIME-IMPORT');
  expect((await run('check', root, '--visual')).report).not.toHaveProperty('productPolicy');
  expect((await run('check', root, '--report')).report).toMatchObject({ status: 'failed' });
});

it('reports the effective policy and keeps disabled and legacy settings distinguishable', async () => {
  const { root, run, save, react } = await fixture();
  await react();
  expect(await run('policy', root)).toMatchObject({
    status: 0,
    report: { status: 'unconfigured', policy: null },
  });
  await save('srijika.rules.json', '{"version":1,"maxMeaningfulLines":50}');
  expect((await run('check', root, '--code')).report).not.toHaveProperty('productPolicy');
  await save('srijika.rules.json', JSON.stringify({ ...policy, enabled: false }));
  expect(await run('policy', root)).toMatchObject({
    status: 0,
    report: {
      status: 'disabled',
      policy: {
        version: 2,
        profile: 'saas',
        ownersRoot: 'src/features',
        maxMeaningfulLines: 1,
        tests: false,
      },
    },
  });
  expect(await run('check', root, '--code')).toMatchObject({
    status: 0,
    report: { productPolicy: { enabled: false, checkedFiles: 0 } },
  });
  await save('srijika.rules.json', '[]');
  expect(await run('policy', root)).toMatchObject({
    status: 1,
    report: {
      status: 'failed',
      diagnostics: [expect.objectContaining({ code: 'product/config' })],
    },
  });
});

it('checks browser and backend policy alongside their normal diagnostics and summaries', async () => {
  const { root, run, save, backend: createBackend } = await fixture();
  for (const [file, source] of Object.entries(browserFiles('vanilla')))
    await save('site/' + file, source);
  const browser = join(root, 'site');
  expect(await run('check', browser)).toMatchObject({ status: 0, report: { ui: null } });
  await save(
    'site/srijika.rules.json',
    JSON.stringify({
      ...policy,
      profile: 'custom',
      ownersRoot: 'public/src/features',
      sharedRoot: 'public/src/shared',
    }),
  );
  expect(await run('check', browser)).toMatchObject({
    status: 1,
    report: {
      architecture: { diagnostics: [] },
      productPolicy: { status: 'failed' },
    },
  });

  const backend = join(root, 'api');
  await createBackend('api');
  expect(await run('backend', 'check', backend)).toMatchObject({
    status: 0,
    report: { diagnostics: [] },
  });
  await save('api/srijika.rules.json', JSON.stringify({ ...policy, profile: 'api' }));
  expect(await run('backend', 'check', backend)).toMatchObject({
    status: 1,
    report: {
      diagnostics: [],
      productPolicy: { status: 'failed' },
    },
  });
  expect(await run('backend', 'check', backend, '--summary')).toMatchObject({
    status: 1,
    report: {
      status: 'failed',
      diagnosticCount: 0,
      productPolicy: { status: 'failed' },
    },
  });
  expect(await run('backend', 'check', backend, '--report')).toMatchObject({
    status: 1,
    report: { status: 'failed' },
  });
  expect(await run('backend', 'check', backend, '--architecture-only')).toMatchObject({
    status: 1,
    report: { productPolicy: { status: 'failed' } },
  });
  await save('api/srijika.rules.json', '{"version":2,"profile":"unrecognized"}');
  expect(await run('backend', 'check', backend, '--architecture-only')).toMatchObject({
    status: 1,
    report: {
      productPolicy: {
        status: 'failed',
        diagnostics: [expect.objectContaining({ file: 'srijika.rules.json' })],
      },
    },
  });
});

it('preserves mixed-workspace selection and enforces policy on strict incremental rechecks', async () => {
  const { root, save, run, react } = await fixture();
  await react('web');
  await save('unrelated/package.json', '{"name":"unrelated"}');
  await save('lib/package.json', '{"name":"lib"}');
  await save(
    'lib/tsconfig.json',
    '{"compilerOptions":{"strict":true,"exactOptionalPropertyTypes":true,"noUncheckedIndexedAccess":true},"include":["src"]}',
  );
  await save('lib/src/index.ts', 'export const value = 1;');
  await save(
    'srijika.workspace.json',
    JSON.stringify({
      version: 3,
      apps: [
        { id: 'web', root: 'web', kind: 'react', dependsOn: ['lib'] },
        { id: 'lib', root: 'lib', kind: 'package' },
        { id: 'unrelated', root: 'unrelated', kind: 'package' },
      ],
    }),
  );
  await save('unrelated/srijika.rules.json', '[]');
  const regular = await run('workspace', 'check', root, '--project-id', 'web');
  expect(regular.status).toBe(0);
  expect(regular.report).not.toHaveProperty('productPolicy');
  await save('web/srijika.rules.json', JSON.stringify(policy));
  expect(await run('workspace', 'check', root, '--project-id', 'web')).toMatchObject({
    status: 1,
    report: {
      status: 'failed',
      productPolicy: [expect.objectContaining({ app: 'web', status: 'failed' })],
    },
  });
  await save('lib/srijika.rules.json', '[]');
  const args = ['workspace', 'check', root, '--project-id', 'web', '--strict', '--incremental'];
  const strict = await run(...args);
  expect(strict.status).toBe(1);
  expect(strict.report['layers']).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ app: 'web', layer: 'product policy', status: 'failed' }),
      expect.objectContaining({ app: 'lib', layer: 'product policy', status: 'failed' }),
    ]),
  );
  expect(strict.report['layers']).not.toContainEqual(
    expect.objectContaining({ app: 'unrelated', layer: 'product policy' }),
  );
  await save('web/srijika.rules.json', JSON.stringify({ ...policy, maxMeaningfulLines: 100 }));
  await save('lib/srijika.rules.json', JSON.stringify({ ...policy, enabled: false }));
  const recovered = await run(...args);
  expect(recovered.report['layers']).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ app: 'web', layer: 'product policy', status: 'passed' }),
      expect.objectContaining({ app: 'lib', layer: 'product policy', status: 'skipped' }),
    ]),
  );
  expect((await run('policy', root, '--app', 'web')).report).toMatchObject({
    status: 'enabled',
    policy: { maxMeaningfulLines: 100 },
  });
}, 30000);

it('checks policies inside a nested service using the registered member identities', async () => {
  const { root, run, save, backend: createBackend } = await fixture();
  await save(
    'srijika.workspace.json',
    JSON.stringify({
      version: 3,
      apps: [{ id: 'shop', kind: 'service', root: 'service' }],
    }),
  );
  await save(
    'service/srijika.workspace.json',
    JSON.stringify({
      version: 2,
      packageManager: 'pnpm',
      apps: [
        { id: 'api', root: 'apps/api', kind: 'api', host: 'shop.test', mount: '/api' },
        {
          id: 'admin',
          root: 'apps/admin',
          kind: 'admin',
          host: 'shop.test',
          mount: '/admin',
          service: 'api',
        },
      ],
    }),
  );
  await save('service/apps/api/package.json', '{"name":"service-api"}');
  await createBackend('service/apps/api');
  await save(
    'service/apps/admin/package.json',
    '{"dependencies":{"@workspace/api-client":"workspace:*"}}',
  );
  await save(
    'service/apps/admin/src/features/dashboard/counter.ts',
    'const initial = 1;\nexport const count = initial;',
  );
  await save('service/apps/admin/srijika.rules.json', JSON.stringify(policy));
  const mixed = await run('workspace', 'check', root);
  expect(mixed).toMatchObject({
    status: 1,
    report: {
      status: 'failed',
      productPolicy: [
        expect.objectContaining({
          app: 'shop::admin',
          layer: 'product policy',
          status: 'failed',
          details: [expect.stringContaining('src/features/dashboard/counter.ts')],
        }),
      ],
    },
  });
  const service = await run('workspace', 'check', join(root, 'service'));
  expect(service).toMatchObject({
    status: 1,
    report: { productPolicy: [expect.objectContaining({ app: 'admin', status: 'failed' })] },
  });

  await save(
    'service/apps/admin/srijika.disclosure.json',
    '{"version":1,"excludePaths":["src/features/dashboard"]}',
  );
  const disclosed = await run('workspace', 'check', root);
  expect(disclosed.status).toBe(1);
  expect(disclosed.text).toContain('[withheld]');
  expect(disclosed.text).not.toContain('counter.ts');
}, 30000);
