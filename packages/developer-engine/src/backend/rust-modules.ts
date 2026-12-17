import { posix } from 'node:path';
import type { BackendImport } from './analyzer.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';
import type { RustItem, RustRef, RustSyntax } from './rust-syntax.js';
import { generatedModule } from './rust-starter.js';
import type { RustCrate } from './rust-workspace.js';

export interface Module {
  crate: RustCrate;
  file: string;
  scope: string[];
  parent?: Module;
  members: Map<string, Member>;
}
type Member = { visibility: RustItem['visibility'] } & (
  { child: Module } | { item: RustItem } | { alias: RustRef } | { external: true }
);

export function logicalPath(module: Module) {
  const { scope, crate } = module;
  // Namespace declarations for features, operations and shared capabilities have no owner of their own.
  let source = posix.join('src', ...scope, scope.length ? 'mod.rs' : 'lib.rs');
  if (scope.length === 1 && ['features', 'shared'].includes(scope[0]!))
    source = 'src/' + scope[0] + '.rs';
  if (scope.length === 3 && scope[0] === 'features' && scope[2] === 'operations')
    source = posix.join('src', ...scope) + '.rs';
  return { root: crate.root, source };
}

function namespace(file: string, crate: RustCrate) {
  const relative = posix.relative(posix.join(crate.root, 'src'), file);
  if (relative.startsWith('../') || crate.entries.includes(file)) return [];
  const parts = relative.slice(0, -3).split('/');
  // The generated #[path] hook mounts a named binding at its containing directory.
  if (parts.at(-1) === 'mod' || (crate.starter?.hooks.has(file) && parts.at(-1) === parts.at(-2)))
    parts.pop();
  return parts;
}

export function rustModules(crates: RustCrate[], syntax: Map<string, RustSyntax>) {
  const diagnostics: BackendDiagnostic[] = [];
  const declarations: BackendImport[] = [];
  const inactive = new Set<string>();
  const ambiguous = new Set<string>();
  const roots = new Map<string, Module>();
  const files = new Map<string, Module>();
  const scopes = new Map<RustRef, Module>();
  const handled = new Set<string>();
  const ordered = [...crates].sort((a, b) => b.root.length - a.root.length);
  const crateOf = (file: string) => ordered.find((c) => !c.root || file.startsWith(c.root + '/'))!;
  const make = (file: string, crate: RustCrate, scope: string[], parent?: Module): Module => ({
    file,
    crate,
    scope,
    members: new Map(),
    ...(parent && { parent }),
  });
  function report(location: SourceLocation, code: string, message: string) {
    diagnostics.push({ ...location, code: 'backend/' + code, message });
  }
  function put(scope: Module, key: string, member: Member, location: SourceLocation) {
    const prior = scope.members.get(key);
    if (prior) {
      // Rust permits the same spelling in separate type and value namespaces.
      if (!('item' in prior && 'item' in member))
        report(
          location,
          'ambiguous',
          'Multiple module bindings for ' + key + '. Use distinct aliases.',
        );
      return;
    }
    scope.members.set(key, member);
  }
  function testRoot(module: Module) {
    while (module.parent) module = module.parent;
    return module.file.startsWith(posix.join(module.crate.root, 'tests') + '/')
      ? module.file
      : undefined;
  }
  function candidates(module: Module, item: RustItem) {
    const test = testRoot(module);
    const directory = test ? posix.dirname(test) : posix.join(module.crate.root, 'src');
    if (item.path) {
      const base = item.scope.length
        ? posix.join(directory, ...module.scope)
        : posix.dirname(module.file);
      const file = posix.join(base, item.path);
      if (
        item.path.includes('\\') ||
        posix.isAbsolute(item.path) ||
        !file.startsWith(directory + '/')
      )
        return [];
      return [file];
    }
    const base =
      !module.parent && !module.scope.length
        ? posix.join(posix.dirname(module.file), item.name)
        : posix.join(directory, ...module.scope, item.name);
    return [base + '.rs', base + '/mod.rs'];
  }
  function hide(file: string) {
    inactive.add(file);
    const dir = file.endsWith('/mod.rs') ? posix.dirname(file) : file.slice(0, -3);
    for (const path of syntax.keys()) if (path.startsWith(dir + '/')) inactive.add(path);
  }
  function populate(unit: Module) {
    if (handled.has(unit.file)) return;
    handled.add(unit.file);
    files.set(unit.file, unit);
    const facts = syntax.get(unit.file)!;
    const nested = new Map<string, Module>([['', unit]]);
    for (const item of facts.items) {
      const scope = nested.get(item.scope.join('/'));
      if (item.inactive) {
        if (item.kind === 'module')
          for (const file of candidates(
            scope ?? { ...unit, scope: [...unit.scope, ...item.scope] },
            item,
          ))
            if (
              !item.path ||
              ownerPath(unit.crate, namespace(file, unit.crate)) ===
                ownerPath(unit.crate, [...unit.scope, ...item.scope, item.name])
            )
              hide(file);
        continue;
      }
      if (!scope) continue;
      const { name, visibility, location } = item;
      if (item.kind === 'item') {
        put(scope, name, { visibility, item }, location);
        continue;
      }
      const parts = [...scope.scope, name];
      if (parts.length > 64) {
        report(location, 'unsupported', 'Module nesting exceeds 64 levels.');
        continue;
      }
      if (item.kind === 'inline') {
        const child = make(unit.file, unit.crate, parts, scope);
        put(scope, name, { visibility, child }, location);
        nested.set([...item.scope, name].join('/'), child);
        continue;
      }
      if (unit.crate.starter?.entry === unit.file && generatedModule(item)) {
        put(scope, name, { visibility, external: true }, location);
        declarations.push({
          specifier: name,
          typeOnly: false,
          location,
          target: { kind: 'external' },
        });
        continue;
      }
      const options = candidates(scope, item);
      const found = options.filter((path) => syntax.has(path));
      if (found.length !== 1) {
        for (const file of found) ambiguous.add(file);
        report(
          location,
          found.length ? 'ambiguous' : 'unresolved',
          found.length
            ? 'Both module layouts exist for ' + name + '.'
            : 'Cannot locate module ' + name + ' in the checked package.',
        );
        continue;
      }
      const target = found[0]!;
      if (
        item.path &&
        ownerPath(unit.crate, namespace(target, unit.crate)) !== ownerPath(unit.crate, parts)
      ) {
        report(location, 'import', 'A path attribute cannot move a module across owners.');
        continue;
      }
      const previous = files.get(target);
      const test = testRoot(scope);
      if (previous && test && testRoot(previous) && test !== testRoot(previous)) {
        // Multiple Cargo integration targets may reuse the same tests/common/mod.rs.
        put(scope, name, { visibility, child: previous }, location);
        declarations.push({
          specifier: name,
          typeOnly: false,
          location,
          target: { kind: 'local', path: target },
        });
        continue;
      }
      if (previous) {
        report(
          location,
          'ambiguous',
          'Module is mounted more than once. Keep a single owner for ' + target + '.',
        );
        continue;
      }
      const child = make(target, unit.crate, parts, scope);
      put(scope, name, { visibility, child }, location);
      declarations.push({
        specifier: name,
        typeOnly: false,
        location,
        target: { kind: 'local', path: target },
      });
      populate(child);
    }
    for (const ref of facts.references) {
      const module = nested.get(ref.scope.join('/'));
      if (!module) continue;
      scopes.set(ref, module);
      if (ref.kind !== 'use') continue;
      const key = ref.alias ?? ref.segments.at(-1);
      if (key && key !== '_' && key !== '*')
        put(module, key, { visibility: ref.visibility ?? 'private', alias: ref }, ref.location);
    }
  }
  for (const crate of crates)
    for (const file of crate.entries) {
      const root = make(file, crate, []);
      roots.set(file, root);
      populate(root);
    }
  // Check unattached handwritten sources as well. A file cannot evade checks by dropping its mod line.
  const priority = (file: string) => (posix.basename(file) === 'mod.rs' ? 0 : 1);
  const unattached = [...syntax.keys()].sort((a, b) => priority(a) - priority(b));
  for (const file of unattached) {
    if (files.has(file) || inactive.has(file)) continue;
    const crate = crateOf(file);
    const parts = namespace(file, crate);
    if (!parts.length) {
      populate(make(file, crate, []));
      continue;
    }
    const key = crate.starter?.entry ?? crate.entries[0] ?? posix.join(crate.root, 'src/lib.rs');
    let node = roots.get(key);
    if (!node) {
      node = make(file, crate, []);
      roots.set(key, node);
    }
    for (const name of parts) {
      const current: Member | undefined = node.members.get(name);
      if (current && 'child' in current) node = current.child;
      else {
        const child = make(file, crate, [...node.scope, name], node);
        node.members.set(name, { visibility: 'public', child });
        node = child;
      }
    }
    if (
      !ambiguous.has(file) &&
      node.file !== file &&
      files.has(node.file) &&
      (node.scope.length === 0 || namespace(node.file, crate).join('/') === parts.join('/'))
    ) {
      report(
        syntax.get(file)!.location,
        'ambiguous',
        'Two source files claim the same Rust module.',
      );
    }
    node.file = file;
    populate(node);
  }
  return { files, scopes, roots, diagnostics, declarations };
}

function ownerPath(crate: RustCrate, parts: string[]) {
  const [group, name, kind, operation] = parts;
  if (group === 'features' && name)
    return posix.join(crate.root, group, name, kind === 'operations' && operation ? operation : '');
  if (group === 'shared' && name) return posix.join(crate.root, group, name);
  return crate.root;
}
