import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const cli = process.env['SRIJIKA_RELEASE_CLI'] ?? resolve('packages/cli/dist/cli.mjs');
const publicRoot = resolve('apps/portal/dist');
const guides = [
  'code-first-plan',
  'vscode',
  'studio-bridge',
  '/reference/studio_plugin_architecture/',
  'backend',
  '/reference/backend_architecture/',
  '/reference/cli_and_fast_runtime/',
  '/reference/feature_slot_part_architecture/',
  '/reference/mvp_acceptance/',
  '/reference/next_adoption/',
  '/reference/payload_compose_deployment/',
  '/reference/payload_next_integration/',
  '/reference/roadmap/',
  '/reference/testing/',
  '/reference/backend_gateways/',
  '/reference/backend_native_gateways/',
  '/reference/backend_native_sqlite/',
  '/reference/backend_static_admin/',
  '/reference/backend_files/',
  '/reference/backend_queues/',
  '/reference/backend_cache/',
  '/reference/backend_impact_graph/',
  '/reference/backend_selection/',
  '/reference/backend_paths/',
  '/reference/backend_release/',
  '/reference/npm_release/',
  '/reference/vscode_release/',
  '/reference/backend_native_quickstart/',
  '/reference/backend_framework_choice/',
  '/reference/backend_upgrade/',
  '/reference/backend_benchmarks/',
  '/reference/backend_restaurant/',
  'backend-setup',
  'typed-consumers',
  'context',
  '/reference/context/',
  'modules',
  '/reference/modules/',
  'browser-games',
  '/reference/backend_rust_service/',
  '/reference/backend_rust_architecture/',
  '/reference/backend_go_architecture/',
  '/reference/backend_python_architecture/',
  '/reference/backend_python_types/',
  '/reference/backend_python_declarations/',
  '/reference/backend_python_service/',
  '/reference/backend_rust_declarations/',
  '/reference/backend_go_declarations/',
  '/reference/backend_go_service/',
  '/reference/backend_go_http/',
  '/reference/backend_go_postgres/',
  '/reference/backend_go_operations/',
  '/reference/backend_go_identity/',
  '/reference/backend_go_permissions/',
  '/reference/backend_go_rollout/',
  '/reference/backend_rust_http/',
  '/reference/backend_rust_postgres/',
  '/reference/backend_rust_operations/',
  '/reference/backend_rust_identity/',
  '/reference/backend_rust_permissions/',
  '/reference/backend_rust_rollout/',
];
const seen = new Set<string>();
const browser = await chromium.launch();
try {
  const reader = await browser.newPage();
  await reader.route('**/*', (route) => route.abort());
  for (const slug of guides) {
    const base = new URL(
      slug.startsWith('/') ? slug : '/docs/' + slug + '/',
      'https://srijika.com',
    );
    const links = await reader.evaluate(
      (html) => {
        const article = new DOMParser()
          .parseFromString(html, 'text/html')
          .querySelector('.sl-markdown-content');
        return (
          article &&
          Array.from(
            article.querySelectorAll('a[href], img[src]'),
            (item) => item.getAttribute('href') ?? item.getAttribute('src')!,
          )
        );
      },
      readFileSync(join(publicRoot, base.pathname, 'index.html'), 'utf8'),
    );
    assert.ok(links?.length, slug);
    for (const link of links) {
      const target = new URL(link, base);
      if (target.origin !== base.origin || seen.has(target.href)) continue;
      seen.add(target.href);
      const path = join(publicRoot, decodeURIComponent(target.pathname));
      const file = statSync(path).isDirectory() ? join(path, 'index.html') : path;
      assert.ok(statSync(file).isFile(), target.href);
      if (target.hash) {
        const found = await reader.evaluate(
          ({ html, id }) => !!new DOMParser().parseFromString(html, 'text/html').getElementById(id),
          { html: readFileSync(file, 'utf8'), id: decodeURIComponent(target.hash.slice(1)) },
        );
        assert.ok(found, target.href);
      }
    }
  }
} finally {
  await browser.close();
}
console.log('Verified guide links and anchors:', seen.size);

const root = mkdtempSync(join(tmpdir(), 'srijika-guides-'));
const shop = join(root, 'shop');
const api = join(shop, 'apps/api');
const run = (cwd: string, ...args: string[]) =>
  execFileSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
try {
  const shell = join(root, 'structure');
  const recipe = 'srijika.backend.json';
  const create = ['backend', 'workspace', 'create'];
  run(root, ...create, shell, '--target', 'typescript', '--mode', 'architecture-only');
  run(shell, 'backend', 'check', 'apps/api', '--architecture-only', '--target', 'typescript');
  const config = join(shell, recipe);
  const replay = join(root, 'replay');
  run(root, ...create, replay, '--config', config);
  const saved = readFileSync(config, 'utf8');
  assert.equal(readFileSync(join(replay, recipe), 'utf8'), saved);
  assert.deepEqual(JSON.parse(saved), {
    version: 1,
    target: 'typescript',
    mode: 'architecture-only',
    adapter: 'none',
    database: 'none',
    auth: 'none',
    apps: [],
  });
  console.log('Verified architecture-only setup and configuration replay.');

  for (const target of ['rust', 'go']) {
    const project = join(root, 'local-' + target);
    const args = [
      ...create,
      project,
      '--target',
      target,
      '--database',
      'sqlite',
      '--apps',
      'admin',
    ];
    const plan = JSON.parse(run(root, ...args, '--dry-run')) as {
      driver: string;
      choice: { target: string };
      migration: { sql: string };
    };
    assert.equal(plan.driver, 'sqlite');
    assert.equal(plan.choice.target, target);
    assert.match(plan.migration.sql, /CREATE TABLE "srijika_data_orders"/);
    assert.match(plan.migration.sql, /CREATE TABLE "srijika_data_accounts"/);
    assert.equal(existsSync(project), false);
    run(root, ...args);
    const service = join(project, 'apps/api');
    assert.equal(
      JSON.parse(readFileSync(join(service, 'srijika.database.json'), 'utf8')).driver,
      'sqlite',
    );
    const preview = run(service, 'backend', 'migrate', 'plan', '--target', target, '--dry-run');
    assert.equal(JSON.parse(preview).sql, plan.migration.sql);
    const module = JSON.parse(
      run(root, 'add', 'settings', '--project', project, '--app', 'api', '--dry-run', '--json'),
    ) as { applied: boolean; target: string; migration: { script: string } };
    assert.equal(module.target, target);
    assert.equal(module.applied, false);
    assert.match(module.migration.script, /CREATE TABLE "srijika_data_settings"/);
    assert.equal(existsSync(join(service, 'src/features/settings/settings.resource.ts')), false);
    assert.equal(existsSync(join(service, '.srijika/local-db/data.sqlite')), false);
  }
  console.log('Verified Rust and Go SQLite previews against the generated workspaces.');

  run(
    root,
    'backend',
    'workspace',
    'create',
    'shop',
    '--database',
    'sqlite',
    '--apps',
    'storefront,seller',
  );
  for (const selector of [
    'orders',
    'orders/field/note',
    'route:GET /api/orders',
    'file:apps/seller/app/page.jsx',
  ]) {
    const output = run(
      shop,
      'context',
      selector,
      '--depth',
      '8',
      '--limit',
      '10',
      '--bytes',
      '4096',
      '--json',
    );
    assert.ok(JSON.parse(output).target.id);
  }
  const graph = ['context', '--graph', '--format', 'markdown'];
  writeFileSync(join(shop, 'connections.md'), run(shop, ...graph));
  run(shop, ...graph, '--check', 'connections.md');
  const preview = JSON.parse(run(api, 'backend', 'setup', '--json')) as {
    driver: string;
    sql: string;
    planId: string;
  };
  assert.equal(preview.driver, 'sqlite');
  assert.match(preview.sql, /CREATE TABLE "srijika_data_orders"/);
  run(api, 'backend', 'setup', '--apply', preview.planId);
  run(api, 'backend', 'setup', '--verify');
  const exported = JSON.parse(run(api, 'backend', 'export', '--react')) as { files: string[] };
  for (const file of ['client.mjs', 'client.ts', 'hooks.ts'])
    assert.ok(exported.files.includes(file));
  const plan = JSON.parse(
    run(shop, 'add', 'auth', '--app', 'api', '--ui', 'seller', '--dry-run', '--json'),
  ) as { applied: boolean; target: string; modules: string[] };
  assert.equal(plan.target, 'typescript');
  assert.equal(plan.applied, false);
  assert.deepEqual(plan.modules, ['auth']);
  console.log('Verified workspace, context, setup, client export and module preview.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
