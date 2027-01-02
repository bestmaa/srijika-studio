import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const host = 'https://srijika.com';
const output = resolve('apps/portal/dist');
const [mode, ...extra] = process.argv.slice(2);
assert(
  (mode === undefined || mode === 'candidate') && !extra.length,
  'Expected candidate or no arguments',
);
const localOnly = mode === 'candidate';
const pages = [
  '/docs/',
  '/docs/product-workflow/',
  '/reference/focused-search/',
  '/reference/live-inspection/',
  '/reference/live-benchmark/',
  '/reference/product-profiles/',
  '/reference/product-policy-checks/',
  '/reference/product-blueprints/',
  '/reference/blueprint-business/',
  '/reference/blueprint-browser/',
  '/reference/game-rules/',
  '/reference/level-workflow/',
  '/reference/game-generation/',
  '/reference/game-solutions/',
  '/reference/game-adapters/',
  '/reference/application-game-services/',
  '/reference/product-packs/',
  '/reference/pack-lifecycle/',
  '/reference/product-work/',
  '/reference/work-policy/',
  '/reference/work-runner/',
  '/reference/work-verify/',
  '/reference/guard/',
  '/reference/guard-memory/',
  '/reference/guard-tests/',
  '/reference/product-rehearsal/',
  '/docs/context/',
  '/docs/workspace-upgrade/',
  '/docs/backend-setup/',
  '/docs/browser-games/',
  '/docs/cli-runtime/',
  '/docs/react-native/',
  '/docs/typed-consumers/',
  '/docs/react-libraries/',
  '/reference/react_libraries/',
  '/reference/library_graph/',
  '/docs/using-studio/',
  '/reference/backend_adapters/',
  '/reference/backend_adapter_tests/',
  '/reference/backend_admin/',
  '/reference/backend_architecture_only/',
  '/reference/backend_bindings/',
  '/reference/backend_cache/',
  '/reference/performance/',
  '/docs/performance/',
  '/reference/admin_navigation/',
  '/reference/backend_data_access/',
  '/reference/vscode_performance/',
  '/reference/backend_database_setup/',
  '/reference/backend_discovery/',
  '/reference/backend_files/',
  '/reference/backend_generation/',
  '/reference/backend_go_architecture/',
  '/reference/backend_go_service/',
  '/reference/backend_impact_graph/',
  '/reference/backend_native_sqlite/',
  '/reference/backend_operations/',
  '/reference/backend_postgres/',
  '/reference/backend_public_api/',
  '/reference/backend_queues/',
  '/reference/backend_rust_architecture/',
  '/reference/backend_rust_service/',
  '/reference/backend_sdk/',
  '/reference/backend_sdk_go/',
  '/reference/backend_sdk_rust/',
  '/reference/backend_selection/',
  '/reference/backend_static_admin/',
  '/reference/inspection/',
  '/reference/modules/',
  '/reference/module-commands/',
  '/reference/module-activation/',
  '/reference/module-lifecycle/',
  '/reference/module-native-lifecycle/',
  '/reference/portable-modules/',
  '/reference/feature-export/',
  '/reference/local-module-archives/',
  '/reference/module-publishers/',
  '/reference/module-registry/',
  '/reference/module-connections/',
  '/reference/module-intents/',
  '/reference/monorepo/',
  '/reference/npm_release/',
  '/reference/resource-workflow/',
  '/reference/vscode_release/',
  '/docs/roadmap/',
  '/reference/roadmap/',
  '/reference/backend_compiler/',
  '/reference/release_task_cost/',
  '/reference/mixed_workspaces/',
  '/reference/workspace-sync/',
  '/reference/workspace-services/',
  '/reference/workspace-dev/',
  '/reference/usage/',
  '/reference/workspace-graph/',
  '/reference/workspace-compare/',
  '/reference/workspace-symbols/',
  '/reference/disclosure/',
  '/reference/workspace-build/',
  '/reference/build-cache/',
  '/reference/artifacts/',
  '/reference/check-reports/',
  '/reference/project-queries/',
  '/reference/work_permissions/',
  '/reference/project-goals/',
  '/reference/edit-claims/',
  '/reference/goal-worktrees/',
  '/reference/task-scheduler/',
  '/reference/project-handoffs/',
  '/reference/integration-checks/',
  '/reference/work-budget/',
  '/reference/task-routing/',
  '/reference/github_issues/',
  '/reference/delivery/',
  '/reference/goal-progress/',
  '/reference/cargo-targets/',
  '/reference/web-bindings/',
  '/reference/wasm_compatibility/',
  '/reference/cargo-builds/',
  '/reference/wasm-benchmark/',
  '/reference/scene-profile/',
  '/reference/material-validation/',
  '/reference/simulation_replay/',
  '/reference/frame-metrics/',
  '/reference/extension-sdk/',
  '/reference/extension-runtime/',
  '/reference/language_analyzers/',
  '/reference/project-providers/',
  '/reference/inspection-views/',
  '/reference/extension-registry/',
  '/reference/workspace-view/',
  '/reference/task_dashboard_data/',
  '/docs/product-status/',
  '/docs/modules/',
  '/reference/tasks/',
  '/reference/feature-recipes/',
  '/reference/context/',
  '/reference/strict-workspaces/',
  '/reference/workspace-discovery/',
  '/reference/affected-tests/',
  '/reference/graph-reuse/',
  '/docs/backend/',
  '/docs/code-first-plan/',
  '/docs/vscode/',
  '/docs/studio-bridge/',
  '/reference/studio_plugin_architecture/',
  '/reference/backend_release/',
  '/reference/backend_paths/',
  '/reference/backend_upgrade/',
  '/reference/backend_native_quickstart/',
  '/reference/backend_framework_choice/',
  '/reference/backend_restaurant/',
  '/reference/backend_benchmarks/',
  '/docs/python/',
  '/reference/backend_python_adapters/',
  '/reference/backend_python_architecture/',
  '/reference/backend_python_asgi/',
  '/reference/backend_python_benchmarks/',
  '/reference/backend_python_declarations/',
  '/reference/backend_python_editor/',
  '/reference/backend_python_gateways/',
  '/reference/backend_python_identity/',
  '/reference/backend_python_impact/',
  '/reference/backend_python_mcp/',
  '/reference/backend_python_modules/',
  '/reference/backend_python_operations/',
  '/reference/backend_python_paths/',
  '/reference/backend_python_postgres/',
  '/reference/backend_python_restaurant/',
  '/reference/backend_python_roles/',
  '/reference/backend_python_service/',
  '/reference/backend_python_sqlite/',
  '/reference/backend_python_types/',
  '/reference/backend_python_workspace/',
  '/reference/backend_python_wsgi/',
];
const { version } = JSON.parse(await readFile('packages/cli/package.json', 'utf8')) as {
  version: string;
};
const release = 'https://github.com/bestmaa/srijika-studio/releases/tag/v' + version;
async function published(path: string) {
  const url = new URL(path, host);
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200, url.href);
  assert.match(response.headers.get('content-type') ?? '', /^text\/html/iu);
  return response.text();
}

async function load(path: string) {
  const local = readFile(join(output, path, 'index.html'), 'utf8');
  if (localOnly) return [await local] as const;
  return Promise.all([local, published(path)]);
}

for (const home of await load('/')) {
  assert(home.includes('/docs/product-workflow/'), 'Missing product workflow guide');
  assert(home.includes('/docs/workspace-upgrade/'), 'The homepage must link to workspace upgrades');
  assert(
    home.includes('/docs/context/#open-another-layer-only-when-needed'),
    'Missing layered context guide',
  );
  assert(home.includes('/docs/modules/#inspect-an-installation'), 'Missing module guide');
  assert(home.includes('/reference/local-module-archives/'), 'Missing archive guide');
  assert(home.includes('/docs/react-libraries/'), 'Missing React library guide');
  assert(home.includes('/docs/performance/'), 'Missing performance guide');
  assert(home.includes('/docs/vscode/#inspect-a-performance-trace'), 'Missing editor trace guide');

  assert(home.includes(release), 'The homepage does not link to the expected release ' + release);
}
assert.equal(new Set(pages).size, pages.length, 'Each guide should be checked once');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.route('**/*', (r) => r.abort());
  for (const path of pages) {
    const [local, live] = await load(path);
    if (path === '/docs/' || path === '/docs/product-status/')
      assert(local.includes('href="/docs/product-workflow/"'), 'Missing product workflow link');
    if (path === '/reference/guard/') {
      const text = await page.evaluate(
        (html) =>
          new DOMParser().parseFromString(html, 'text/html').querySelector('.sl-markdown-content')
            ?.textContent ?? '',
        local,
      );
      for (const example of [
        'guard policy',
        'guard plan',
        'guard verify --apply',
        'guard finish',
        'guard wire',
      ]) {
        assert(text.includes(example), 'Missing Guard example ' + example);
      }
      assert(text.includes('@srijika/cli@' + version), 'Guard guide must use the release CLI');
    }
    if (path === '/docs/product-workflow/') {
      const guide = await page.evaluate(
        (html) =>
          new DOMParser().parseFromString(html, 'text/html').querySelector('.sl-markdown-content')
            ?.textContent ?? '',
        local,
      );
      for (const command of [
        'srijika focus',
        'srijika live serve',
        'srijika policy',
        'srijika create shop',
        'srijika game generate',
        'srijika features leaderboard',
        'srijika pack install',
        'srijika work run',
      ])
        assert(guide.includes(command), 'Missing product command ' + command);
      for (const link of [
        '/reference/focused-search/',
        '/reference/live-inspection/',
        '/reference/product-policy-checks/',
        '/reference/product-blueprints/',
        '/reference/level-workflow/',
        '/reference/application-game-services/',
        '/reference/pack-lifecycle/',
        '/reference/work-runner/',
        '/reference/product-rehearsal/',
        '/reference/delivery/',
      ])
        assert(local.includes('href="' + link + '"'), 'Missing product reference ' + link);
      assert(guide.includes('--apply'), 'Missing explicit plan approval');
      assert(guide.includes('--migration-consent'), 'Missing separate migration consent');
    }
    if (path === '/reference/backend_static_admin/') {
      assert(local.includes('--bundle'), 'Missing compatibility flag');
      assert(local.includes('team.js') && local.includes('graph.js'), 'Missing optional panels');
    }
    if (path === '/docs/react-libraries/') {
      assert(local.includes('srijika library types'), 'Missing type check');
      assert(local.includes('/reference/library_graph/'), 'Missing dependency guide');
      assert(local.includes('/reference/react_libraries/'), 'Missing preview guide');
    }
    if (path === '/docs/performance/') {
      for (const link of [
        '/reference/admin_navigation/',
        '/reference/backend_data_access/',
        '/reference/performance/',
        '/reference/vscode_performance/',
      ])
        assert(local.includes('href="' + link + '"'), 'Missing workflow link ' + link);
      assert(local.includes('srijika performance check --strict'), 'Missing strict check');
    }
    if (path === '/docs/modules/') {
      assert(local.includes('inspect-an-installation'), 'Missing installation walkthrough');
      assert(local.includes('srijika module status'), 'Missing module status example');
    }
    if (path === '/docs/vscode/') {
      assert(local.includes('manage-local-modules'), 'Missing editor walkthrough');
      assert(local.includes('inspect-a-performance-trace'), 'Missing performance walkthrough');
      assert(local.includes('srijika.performanceCli'), 'Missing trusted CLI setting');
    }
    if (path.startsWith('/reference/module') || path === '/reference/local-module-archives/') {
      assert(
        !local.includes('development build'),
        'Guide requires an unpublished build at ' + path,
      );
    }

    if (path === '/docs/context/') {
      assert(local.includes('open-another-layer-only-when-needed'), 'Missing context walkthrough');
      assert(local.includes('--estimate'), 'Missing cost preview example');
    }
    if (
      [
        '/docs/context/',
        '/docs/workspace-upgrade/',
        '/reference/context/',
        '/reference/workspace-services/',
      ].includes(path)
    ) {
      const text = await page.evaluate(
        (html) =>
          new DOMParser()
            .parseFromString(html, 'text/html')
            .querySelector('.sl-markdown-content')
            ?.textContent?.replace(/\s+/gu, ' ') ?? '',
        local,
      );
      for (const prefix of ['after ', 'after CLI ', 'follow CLI ']) {
        assert(!text.includes(prefix + version), 'Guide defers current features at ' + path);
      }
    }
    const matches = await page.evaluate(
      ([a, b]) => {
        function article(html: string) {
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const body = doc.querySelector('.sl-markdown-content');
          const heading = doc.querySelector('h1')?.textContent?.trim();
          if (!heading || !body?.querySelector('h2')) throw Error('Missing guide article');
          const links = Array.from(body.querySelectorAll('a[href]'), (item) =>
            item.getAttribute('href'),
          );
          const text = body.textContent?.replace(/\s+/gu, ' ').trim();
          return JSON.stringify({ heading, text, links });
        }
        const expected = article(a);
        return b === undefined || expected === article(b);
      },
      [local, live] as const,
    );
    assert(matches, 'Published guide differs from the release build at ' + path);
    console.log('Verified', localOnly ? path : host + path);
  }
} finally {
  await browser.close();
}
