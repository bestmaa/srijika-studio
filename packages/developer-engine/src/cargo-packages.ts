import { posix } from 'node:path';
import type { TomlTableWithoutBigInt as Table } from 'smol-toml';
import { cargoManifest, rustDirectory, rustWorkspace } from './backend/rust-manifest.js';
import type { CargoInputs } from './cargo-inputs.js';
import type { CargoCrate, CargoDependency, CargoTarget } from './cargo-model.js';

const invalid = () => new Error('Unsupported Cargo metadata.');
function object(value: unknown): Table {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Date)
    throw invalid();
  return value as Table;
}
function name(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/.test(value))
    throw invalid();
  return value;
}
function list(value: unknown): string[] {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.length > 256 ||
    !value.every(
      (v): v is string =>
        typeof v === 'string' && /^[A-Za-z0-9_+][A-Za-z0-9_+.:?/-]{0,127}$/.test(v),
    )
  )
    throw invalid();
  return value;
}
const under = (dir: string, path: string) =>
  dir === '.' || path === dir || path.startsWith(dir + '/');
function matches(pattern: string, path: string) {
  if (pattern.length > 512) throw invalid();
  if (pattern === '.') return path === '.';
  const parts = pattern.replace(/^\.\//, '').replace(/\/$/, '').split('/');
  if (
    parts.length > 20 ||
    parts.some(
      (p, i) =>
        p === '..' ||
        (!/^[\w.@-]+$/u.test(p) && p !== '*' && !(p === '**' && i === parts.length - 1)),
    )
  )
    throw invalid();
  const actual = path.split('/');
  return (
    (parts.at(-1) === '**' ? actual.length >= parts.length - 1 : actual.length === parts.length) &&
    parts.every((part, i) => part === '**' || part === '*' || part === actual[i])
  );
}
function workspace(root: string, id: string, data: Table) {
  const { members, exclude, dependencies } = rustWorkspace(data);
  const skipped = (dir: string) =>
    exclude.some((p) => matches(p, posix.relative(root, dir) || '.'));
  return { root, id, dependencies, members, skipped };
}
type Workspace = ReturnType<typeof workspace>;
interface Package {
  root: string;
  id: string;
  name: string;
  data: Table;
  workspace: Workspace | null;
}

function dependencies(pkg: Package, packages: Map<string, Package>, scan: CargoInputs) {
  const found: CargoDependency[] = [];
  const sections = new Map<string | null, Table>([[null, pkg.data]]);
  for (const [key, section] of Object.entries(object(pkg.data['target']))) {
    if (key.length > 256 || !/^[\w. ()=",-]+$/u.test(key)) {
      scan.issue(pkg.id, 'unsupported-condition');
      continue;
    }
    sections.set(key, object(section));
  }
  for (const [cfg, section] of sections)
    for (const [key, kind] of [
      ['dependencies', 'normal'],
      ['dev-dependencies', 'dev'],
      ['build-dependencies', 'build'],
      ['dev_dependencies', 'dev'],
      ['build_dependencies', 'build'],
    ] as const)
      for (const [alias, value] of Object.entries(object(section[key]))) {
        if (found.length >= 512) throw invalid();
        const local = typeof value === 'string' ? {} : object(value);
        let spec = local,
          dir = pkg.root;
        if (local['workspace'] !== undefined) {
          const inherited = pkg.workspace?.dependencies[alias];
          if (
            !pkg.workspace ||
            inherited === undefined ||
            local['workspace'] !== true ||
            local['path'] !== undefined ||
            local['package'] !== undefined
          ) {
            scan.issue(pkg.id, 'workspace-dependency');
            continue;
          }
          spec = typeof inherited === 'string' ? {} : object(inherited);
          dir = pkg.workspace.root;
        }
        const expected = name(spec['package'] ?? alias);
        let crate: string | null = null;
        if (spec['path'] !== undefined) {
          const target = packages.get(rustDirectory(dir, spec['path']) || '.');
          if (!target || target.name !== expected || spec['git'] !== undefined)
            scan.issue(pkg.id, 'missing-path-dependency');
          else crate = target.id;
        }
        found.push({
          alias: name(alias),
          name: expected,
          crate,
          kind,
          cfg,
          optional: local['optional'] === true,
          defaultFeatures: (local['default-features'] ?? spec['default-features']) !== false,
          features: [...new Set([...list(spec['features']), ...list(local['features'])])],
        });
      }
  return found;
}
function targets(pkg: Package, files: string[], scan: CargoInputs) {
  const settings = object(pkg.data['package']);
  const result: CargoTarget[] = [];
  function add(kind: CargoTarget['kind'], label: string, file: string, row: Table = {}) {
    if (!files.includes(file)) {
      scan.issue(pkg.id, 'missing-target');
      return;
    }
    if (result.length >= 128) throw invalid();
    if (result.some((t) => t.kind === kind && t.name === label)) {
      scan.issue(pkg.id, 'ambiguous-target');
      return;
    }
    const types = list(row['crate-type']);
    result.push({
      kind,
      name: name(label),
      file,
      types: types.length
        ? types
        : [kind === 'lib' ? (row['proc-macro'] === true ? 'proc-macro' : 'lib') : 'bin'],
      requiredFeatures: list(row['required-features']),
      exports: [],
    });
  }
  const file = (path: unknown) => rustDirectory(pkg.root, path);
  const library = object(pkg.data['lib']);
  if (
    pkg.data['lib'] !== undefined ||
    (settings['autolib'] !== false && files.includes(file('src/lib.rs')))
  ) {
    add(
      'lib',
      name(library['name'] ?? pkg.name).replaceAll('-', '_'),
      file(library['path'] ?? 'src/lib.rs'),
      library,
    );
  }
  const build = settings['build'];
  if (build !== false && (build !== undefined || files.includes(file('build.rs')))) {
    add('build', 'build-script-build', file(typeof build === 'string' ? build : 'build.rs'));
    scan.issue(pkg.id, 'build-script');
  }
  for (const [kind, dir] of [
    ['bin', 'src/bin'],
    ['example', 'examples'],
    ['test', 'tests'],
    ['bench', 'benches'],
  ] as const) {
    const auto = new Map<string, string>();
    if (kind === 'bin' && files.includes(file('src/main.rs')))
      auto.set(pkg.name, file('src/main.rs'));
    for (const path of files) {
      const rel = posix.relative(file(dir), path);
      const match = /^([\w-]+)(?:\.rs|\/main\.rs)$/.exec(rel);
      if (match) {
        const label = match[1]!;
        if (auto.has(label)) scan.issue(pkg.id, 'ambiguous-target');
        else auto.set(label, path);
      }
    }
    const rows = pkg.data[kind] ?? [];
    if (!Array.isArray(rows) || rows.length > 128) throw invalid();
    for (const value of rows) {
      const row = object(value),
        label = name(row['name'] ?? pkg.name);
      const path = row['path'] === undefined ? auto.get(label) : file(row['path']);
      if (path) add(kind, label, path, row);
      else scan.issue(pkg.id, 'missing-target');
    }
    if (settings[kind === 'bench' ? 'autobenches' : 'auto' + kind + 's'] === false) continue;
    for (const [label, path] of auto)
      if (!result.some((t) => t.kind === kind && (t.name === label || t.file === path)))
        add(kind, label, path);
  }
  if (!result.some((t) => t.kind !== 'build')) scan.issue(pkg.id, 'missing-target');
  return result;
}
export function cargoPackages(scan: CargoInputs) {
  const workspaces: Workspace[] = [],
    packages = new Map<string, Package>();
  const paths = [...scan.sources.keys()];
  const manifests = paths.filter((p) => posix.basename(p) === 'Cargo.toml');
  if (manifests.length > 128) throw invalid();
  for (const id of manifests) {
    const root = posix.dirname(id);
    const data = cargoManifest(scan.sources.get(id)!, id);
    if (data['workspace']) workspaces.push(workspace(root, id, data));
    if (data['package'])
      packages.set(root, {
        id,
        root,
        name: name(object(data['package'])['name']),
        data,
        workspace: null,
      });
    else if (!data['workspace']) scan.issue(id, 'missing-package');
  }
  workspaces.sort(
    (a, b) => Number(a.root === '.') - Number(b.root === '.') || b.root.length - a.root.length,
  );
  for (const ws of workspaces) {
    const members = new Set(ws.members);
    for (const pkg of packages.values()) {
      if (!under(ws.root, pkg.root)) continue;
      const relative = posix.relative(ws.root, pkg.root) || '.';
      let included = pkg.root === ws.root;
      for (const p of ws.members)
        if (matches(p, relative)) {
          members.delete(p);
          included = true;
        }
      if (!included || ws.skipped(pkg.root)) continue;
      if (pkg.workspace || workspaces.find((w) => under(w.root, pkg.root)) !== ws)
        scan.issue(ws.id, 'nested-workspace');
      else pkg.workspace = ws;
    }
    if (members.size) scan.issue(ws.id, 'missing-member');
  }
  // Cargo also admits local dependencies underneath a workspace unless excluded.
  const queued = [...packages.values()].filter((pkg) => pkg.workspace);
  for (const pkg of queued) {
    const ws = pkg.workspace!;
    for (const dep of dependencies(pkg, packages, scan)) {
      if (!dep.crate) continue;
      const local = packages.get(posix.dirname(dep.crate))!;
      if (
        !local.workspace &&
        under(ws.root, local.root) &&
        !ws.skipped(local.root) &&
        workspaces.find((w) => under(w.root, local.root)) === ws
      ) {
        local.workspace = ws;
        queued.push(local);
      }
    }
  }
  const crates: CargoCrate[] = [];
  const byDepth = [...packages.keys()].sort(
    (a, b) => Number(a === '.') - Number(b === '.') || b.length - a.length,
  );
  let edges = 0,
    totalTargets = 0;
  for (const pkg of packages.values()) {
    const { name: label, root, id, data } = pkg;
    const ws = pkg.workspace;
    const declared = object(data['package'])['workspace'];
    if (declared !== undefined && (rustDirectory(root, declared) || '.') !== ws?.root)
      scan.issue(id, 'workspace-membership');
    const inputs = paths.filter((path) => {
      if (path === id || path === ws?.id) return true;
      if (path.endsWith('.rs')) return byDepth.find((dir) => under(dir, path)) === root;
      if (posix.basename(path) === 'Cargo.toml') return false;
      const folder = posix.dirname(path);
      return under(posix.basename(folder) === '.cargo' ? posix.dirname(folder) : folder, root);
    });
    const deps = dependencies(pkg, packages, scan);
    if ((edges += deps.length) > 4096) throw invalid();
    const features = Object.fromEntries(
      Object.entries(object(data['features'])).map(([key, value]) => [
        list([key])[0]!,
        list(value),
      ]),
    );
    for (const dep of deps)
      if (
        dep.optional &&
        !Object.hasOwn(features, dep.alias) &&
        !Object.values(features).some((v) => v.includes('dep:' + dep.alias))
      )
        features[dep.alias] = ['dep:' + dep.alias];
    const outputs = targets(
      pkg,
      inputs.filter((f) => f.endsWith('.rs')),
      scan,
    );
    if ((totalTargets += outputs.length) > 1024) throw invalid();
    crates.push({
      id,
      name: label,
      root,
      workspace: ws?.id ?? null,
      revision: scan.revision(inputs),
      features,
      inputs,
      dependencies: deps,
      targets: outputs,
    });
  }
  return crates;
}
