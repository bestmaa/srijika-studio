import { posix } from 'node:path';
import type { BackendImport, ImportTarget } from './analyzer.js';
import type { BackendDiagnostic } from './model.js';
import type { PythonImport } from './python-imports.js';
import type { PythonSyntax } from './python-syntax.js';
import type { pythonEdges } from './python-workspace.js';

export function logicalPythonSource(path: string) {
  const parts = path.split('/');
  const index = parts.findIndex((part) => part === 'features' || part === 'shared');
  if (index < 0 || parts[index + 1] === '__init__.py')
    return { root: '', source: 'src/project/' + path };
  const prefix = parts.slice(0, index);
  if (prefix.at(-1) === 'src') prefix.pop();
  const nested = parts.slice(index);
  // A single-file feature, operation or shared capability has the same facade as a package.
  if (nested.length === 2 || (nested.length === 4 && nested[2] === 'operations')) {
    nested.push(nested.pop()!.slice(0, -3), '__init__.py');
  }
  return { root: prefix.join('/'), source: 'src/' + nested.join('/') };
}

function matches(base: string, syntax: ReadonlyMap<string, PythonSyntax>) {
  return [base + '.py', posix.join(base, '__init__.py')].filter((name) => syntax.has(name));
}

function pythonRoots(syntax: ReadonlyMap<string, PythonSyntax>) {
  const local = new Set(['features', 'shared', 'src']);
  for (const file of syntax.keys()) {
    const names = file.split('/');
    local.add(names[0]!.replace(/\.py$/u, ''));
    if (names[0] === 'src' && names[1]) local.add(names[1].replace(/\.py$/u, ''));
  }
  return (file: string, name: string) => {
    const dots = name.match(/^\.+/u)?.[0].length ?? 0;
    if (!dots) {
      const key = name.split('.')[0]!;
      if (!local.has(key)) return;
      const path = name.replaceAll('.', '/');
      return [path, 'src/' + path];
    }
    const parts = file.split('/').slice(0, -1);
    const keep = parts.length + 1 - dots;
    if (keep < 0 || (keep === 0 && !syntax.has('__init__.py'))) return [];
    const suffix = name.slice(dots).replaceAll('.', '/');
    return [[...parts.slice(0, keep), suffix].filter(Boolean).join('/')];
  };
}

function resolveModule(
  file: string,
  bases: string[],
  ref: PythonImport,
  syntax: ReadonlyMap<string, PythonSyntax>,
) {
  const paths = new Set<string>();
  for (const base of bases) {
    const parents = matches(base, syntax);
    const member = ref.member;
    const found = member && member !== '*' ? matches(posix.join(base, member), syntax) : [];
    if (
      found.length &&
      !parents.some((path) => path !== file && syntax.get(path)!.declarations.has(member!))
    ) {
      for (const item of found) paths.add(item);
    } else
      for (const item of parents)
        if (!(item === file && member && /^\.+$/u.test(ref.specifier!))) paths.add(item);
  }
  return [...paths].sort();
}

function checkExport(
  file: string,
  path: string,
  ref: PythonImport,
  tree: PythonSyntax,
  diagnostics: BackendDiagnostic[],
) {
  const { member, memberLocation } = ref;
  if (!member || !memberLocation || member === '*' || file === path) return;
  const dir = posix.dirname(path);
  const facade = path.endsWith('/__init__.py');
  if (facade && file.startsWith(dir + '/')) return;
  if (!tree.exports.has(member) && (tree.explicit || member.startsWith('_') || facade)) {
    diagnostics.push({
      ...memberLocation,
      code: 'backend/python-export',
      message: 'Import a public Python name or re-export it from the package entry point.',
    });
  }
}

export function pythonResolver(
  syntax: ReadonlyMap<string, PythonSyntax>,
  edges: Awaited<ReturnType<typeof pythonEdges>>,
  diagnostics: BackendDiagnostic[],
) {
  const roots = pythonRoots(syntax);
  let inspected = 0;
  function missing(
    ref: PythonImport,
    kind: 'unresolved' | 'ambiguous',
    candidates: string[],
  ): ImportTarget {
    diagnostics.push({
      ...ref.location,
      code: 'backend/' + kind,
      message:
        kind === 'ambiguous'
          ? 'Choose a single local Python module.'
          : 'Unable to resolve the local Python import.',
    });
    return { kind, candidates };
  }
  function target(file: string, ref: PythonImport, specifier: string): ImportTarget {
    const bases = roots(file, specifier);
    if (!bases) return { kind: 'external' };
    const candidates = resolveModule(file, bases, ref, syntax);
    if (candidates.length !== 1)
      return missing(ref, candidates.length ? 'ambiguous' : 'unresolved', candidates);
    const path = candidates[0]!;
    const named = ref.member && bases.some((base) => matches(base, syntax).includes(path));
    const tree = syntax.get(path)!;
    if (named) checkExport(file, path, ref, tree, diagnostics);
    else if (ref.binding) {
      for (const [member, memberLocation] of syntax.get(file)!.members.get(ref.binding) ?? []) {
        if (++inspected > 65536)
          throw new Error('Python check exceeds 65536 imported attribute uses.');
        checkExport(file, path, { ...ref, member, memberLocation }, tree, diagnostics);
      }
    }
    return { kind: 'local', path };
  }
  return (file: string, ref: PythonImport): BackendImport[] => {
    const { specifier, location, typeOnly } = ref;
    const edge = { specifier, location, typeOnly };
    if (specifier !== null) return [{ ...edge, target: target(file, ref, specifier) }];
    const selected = edges.take(file, location.line);
    if (!selected) {
      diagnostics.push({
        ...location,
        code: 'backend/python-edge',
        message:
          'Use a literal import or list reviewed targets for this call in srijika.python.json.',
      });
      return [{ ...edge, target: { kind: 'unresolved', candidates: [] } }];
    }
    if (!selected.length) return [{ ...edge, target: { kind: 'external' } }];
    return selected.map((path) => ({
      ...edge,
      target: syntax.has(path) ? { kind: 'local', path } : missing(ref, 'unresolved', []),
    }));
  };
}
