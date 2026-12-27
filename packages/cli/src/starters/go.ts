import { managedOrders } from './orders.js';
import type { WorkspaceChoice } from '../workspace-choice.js';
import { directRun, externalHost, options, router } from './go-host.js';

type Assets = Readonly<Record<string, string>>;
const app = 'apps/api/';
const command = 'cmd/orders/';
const service = 'apps/api/.srijika/generated/backend/go-postgres';
const example = 'examples/go-postgres/';

function asset(assets: Assets, path: string) {
  const source = assets[path];
  if (!source) throw new Error('Missing Go starter file: ' + path);
  return source;
}

function workspace(modules: string[]) {
  return (
    'go 1.25.0\n\nuse (\n' +
    modules
      .sort()
      .map((dir) => '\t./' + dir + '\n')
      .join('') +
    ')\n'
  );
}

function architecture() {
  return {
    'go.work': workspace(['apps/api']),
    'apps/api/go.mod': 'module example.org/orders\n\ngo 1.25.0\n',
    'apps/api/cmd/orders/main.go': `package main

import (
	"fmt"

	"example.org/orders/src/features/orders"
)

func main() {
	order := orders.Order{Number: 1, Items: []string{"Rice", "Soup"}}
	fmt.Println(order.Summary())
}
`,
    'apps/api/src/features/orders/order.go': `package orders

import "fmt"

type Order struct {
	Number int
	Items  []string
}

func (o Order) Summary() string {
	return fmt.Sprintf("Order %d (%d items)", o.Number, len(o.Items))
}
`,
  };
}

function runtime(config: WorkspaceChoice, assets: Assets) {
  const files: Record<string, string> = {};
  const modules = ['go-operations', 'go-storage'];
  if (config.database === 'sqlite') modules.push('go-sqlite');
  if (config.auth === 'builtin') modules.push('go-identity');
  if (config.adapter !== 'none') modules.push('go-http');
  for (const name of modules) {
    const dest = 'runtime/' + name + '/';
    const source = (name === 'go-http' ? 'examples/' : 'packages/') + name + '/';
    files[dest + 'go.mod'] = asset(assets, source + 'go.mod');
    for (const [key, content] of Object.entries(assets)) {
      if (!key.startsWith(source) || key.endsWith('_test.go')) continue;
      const file = key.slice(source.length);
      if (name === 'go-http') {
        if (!/^(adapter|listener|routing|standard)\/[^/]+\.go$/u.test(file)) continue;
        if (config.adapter === 'custom' && file.startsWith('standard/')) continue;
      } else if (file.startsWith('cmd/') || !(file.endsWith('.go') || file === 'go.sum')) continue;
      files[dest + file] = content;
    }
  }
  files['go.work'] = workspace(['apps/api', service, ...modules.map((name) => 'runtime/' + name)]);
  return files;
}

function host(config: WorkspaceChoice, assets: Assets) {
  const files: Record<string, string> = {};
  const builtin = config.auth === 'builtin';
  const direct = config.adapter === 'none';
  const common = ['main', 'direct', 'frame', 'health', 'check', 'history', 'pin'];
  if (!direct) common.push('run', 'http', 'probe', 'observed', 'trace');
  if (builtin)
    common.push(
      'admin',
      'assets',
      'asset_bundle',
      'asset_config',
      'asset_file',
      'asset_path',
      'asset_policy',
      'asset_route',
      'app',
      'capabilities',
      'field',
      'graph',
      'host',
      'links',
      'managed',
      'module',
      'options',
      'provider',
      'revision',
      'router',
    );
  else {
    files['app.go'] = externalHost;
    files['options.go'] = options(direct);
    if (direct) files['run.go'] = directRun;
    else files['router.go'] = router(config.adapter === 'custom');
  }
  for (const file of common) files[file + '.go'] = asset(assets, example + command + file + '.go');
  if (config.database === 'sqlite') {
    files['run.go'] = files['run.go']!.replace(/import \([^)]*\)\r?\n\r?\n/u, '').replace(
      'postgres.FromEnv(context.Background(), postgres.Settings{})',
      builtin ? 'openDatabase(cfg.root)' : 'openDatabase("")',
    );
    files['local.go'] = `package main

import (
	"context"
	"os"

	"github.com/bestmaa/srijika-studio/packages/go-sqlite"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func openDatabase(root string) (storage.Database, error) {
	if root == "" {
		root = databaseRoot()
	}
	return sqlite.Open(context.Background(), root, postgres.Settings{})
}

func databaseRoot() string {
	if _, err := os.Lstat("srijika.database.json"); os.IsNotExist(err) {
		return "apps/api"
	}
	return "."
}
`;
  }
  return Object.fromEntries(
    Object.entries(files).map(([file, body]) => [app + command + file, body]),
  );
}

function source(assets: Assets, hybrid: boolean) {
  const files: Record<string, string> = {};
  for (const [key, content] of Object.entries(assets)) {
    if (!key.startsWith(example + 'src/') || key.endsWith('_test.go')) continue;
    const file = key.slice(example.length);
    if (hybrid || file.startsWith('src/shared/access/')) files[app + file] = content;
  }
  const manifest = 'srijika.bindings.json';
  const original = asset(assets, example + manifest);
  if (hybrid) files[app + manifest] = original;
  else {
    const {
      targets: {
        go: { providers, policies },
      },
    } = JSON.parse(original) as {
      targets: { go: { providers: unknown; policies: unknown } };
    };
    const data = { version: 1, targets: { go: { providers, policies } } };
    files[app + manifest] = JSON.stringify(data, null, 2) + '\n';
    files[app + 'src/features/orders/orders.resource.ts'] = managedOrders;
  }
  return files;
}

export function goStarter(config: WorkspaceChoice, assets: Assets): Record<string, string> {
  if (config.mode === 'architecture-only') return architecture();
  return {
    [app + 'go.mod']: asset(assets, example + 'go.mod'),
    ...runtime(config, assets),
    ...host(config, assets),
    ...source(assets, config.mode === 'hybrid'),
  };
}
