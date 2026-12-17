import type { WorkspaceChoice } from '../workspace-choice.js';
import { managedOrders } from './orders.js';
import { rustLock, rustManifest } from './rust-cargo.js';
import { rustDirect } from './rust-direct.js';
import { bearerHost } from './rust-host.js';

function architecture(): Record<string, string> {
  return {
    'apps/api/Cargo.toml': `[workspace]

[package]
name = "srijika-orders"
version = "0.1.0"
edition = "2024"
publish = false
`,
    'apps/api/Cargo.lock': `version = 4

[[package]]
name = "srijika-orders"
version = "0.1.0"
`,
    'apps/api/src/lib.rs': '#![forbid(unsafe_code)]\npub mod features;\n',
    'apps/api/src/features/mod.rs': 'pub mod orders;\n',
    'apps/api/src/features/orders/mod.rs': `pub fn total(quantity: u32, unit_cents: u32) -> Option<u32> {
    quantity.checked_mul(unit_cents)
}

#[test]
fn handles_overflow() {
    assert_eq!(total(2, 300), Some(600));
    assert_eq!(total(2, u32::MAX), None);
}
`,
  };
}

const source = 'examples/rust-postgres/';
function managed(files: Record<string, string>) {
  const {
    targets: {
      rust: { providers, policies },
    },
  } = JSON.parse(files['srijika.bindings.json']!) as {
    targets: { rust: { providers: unknown; policies: unknown } };
  };
  const data = { version: 1, targets: { rust: { providers, policies } } };
  files['srijika.bindings.json'] = JSON.stringify(data, null, 2) + '\n';
  files['src/features/orders/orders.resource.ts'] = managedOrders;
}

export function rustStarter(
  config: WorkspaceChoice,
  assets: Readonly<Record<string, string>>,
): Record<string, string> {
  if (config.mode === 'architecture-only') return architecture();
  const builtin = config.auth === 'builtin';
  const http = config.adapter === 'starter';
  const workspace: Record<string, string> = {};
  const files: Record<string, string> = {};
  for (const [key, text] of Object.entries(assets)) {
    if (key.split('/').some((part) => !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u.test(part)))
      throw new Error('Invalid Rust starter path.');
    if (
      /^crates\/backend-(?:operations|storage|identity)\/(?:Cargo\.toml$|(?:src|examples)\/)/u.test(
        key,
      )
    ) {
      if (builtin || !key.startsWith('crates/backend-identity/')) workspace[key] = text;
      continue;
    }
    if (config.database === 'sqlite' && key.startsWith('crates/backend-sqlite/'))
      workspace[key] = text;
    if (!key.startsWith(source)) continue;
    const file = key.slice(source.length);
    if (
      !file.startsWith('src/') &&
      !['Cargo.toml', 'Cargo.lock', 'srijika.bindings.json'].includes(file)
    )
      continue;
    if (!builtin && (file.startsWith('src/app/') || file === 'src/options.rs')) continue;
    if (!http && /^src\/(?:app|direct|http|server|main)(?:\/|\.rs$)/u.test(file)) continue;
    if (config.mode === 'managed' && file.startsWith('src/features/')) continue;
    files[file] = text;
  }
  if (config.database === 'sqlite') {
    files['Cargo.toml'] += 'srijika-sqlite = { path = "../../crates/backend-sqlite" }\n';
    files['Cargo.lock'] = assets['packages/cli/scripts/sqlite-orders.lock']!;
  }
  files['Cargo.toml'] = rustManifest(files['Cargo.toml']!, http, builtin);
  files['Cargo.lock'] = rustLock(files['Cargo.lock']!, http, builtin);
  if (config.mode === 'managed') managed(files);
  if (!http) Object.assign(files, rustDirect(config.adapter === 'custom'));
  else if (!builtin) bearerHost(files);
  if (config.database === 'sqlite') localStorage(files, builtin);
  for (const [path, text] of Object.entries(files)) workspace['apps/api/' + path] = text;
  return workspace;
}

function localStorage(files: Record<string, string>, builtin: boolean) {
  for (const [key, text] of Object.entries(files)) {
    if (!key.endsWith('.rs')) continue;
    const root = builtin ? (key === 'src/main.rs' ? 'root.as_deref()' : 'root') : 'None';
    files[key] = text
      .replace('Readiness::open()', 'Readiness::open(' + root + ')')
      .replace('use srijika_storage::Postgres;', 'use srijika_sqlite::Local as Store;')
      .replaceAll(/\bPostgres\b/gu, 'Store');
  }
  files['src/readiness.rs'] = files['src/readiness.rs']!.replace(
    'mod ping;',
    'mod local;\nmod ping;',
  )
    .replace('use srijika_sqlite::Local as Store;', '')
    .replace('pub async fn open()', 'pub async fn open(root: Option<&str>)')
    .replace('pub db: Store,', 'pub db: srijika_sqlite::Local,')
    .replace(
      'Store::from_env(Default::default())',
      'srijika_sqlite::Local::open(local::root(root), Default::default())',
    )
    .replace(
      'Check DATABASE_URL and TLS settings.',
      'Check database selection, migrations, owner.lock and DATABASE_URL.',
    );
  files['src/readiness/local.rs'] = `use std::path::Path;

pub(super) fn root(managed: Option<&str>) -> &Path {
    if let Some(dir) = managed {
        return Path::new(dir);
    }
    if matches!(Path::new("srijika.database.json").try_exists(), Ok(false)) {
        return Path::new("apps/api");
    }
    Path::new(".")
}
`;
}
