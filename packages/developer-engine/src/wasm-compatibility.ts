import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import ts from 'typescript';
import { digest } from './backend/impact.js';
import { disclosurePolicy } from './disclosure.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { readWasmInterface, wasmValueTypes } from './wasm-interface.js';
import { webSnapshot } from './web-bindings.js';

const primitives = ['number', 'bigint', 'boolean', 'string', 'void', 'undefined', 'null'] as const;
const primitive = Type.Union(primitives.map((type) => Type.Literal(type)));
const abiValue = Type.Union(wasmValueTypes.map((type) => Type.Literal(type)));
const name = Type.String({ minLength: 1, maxLength: 256 });
const path = Type.String({ minLength: 1, maxLength: 512 });
const fingerprint = Type.String({ pattern: '^[a-f0-9]{64}$' });
const strict = { additionalProperties: false } as const;
const uint = Type.Integer({ minimum: 0, maximum: 0xffffffff });
const limits = { min: uint, max: Type.Union([uint, Type.Null()]) };
const abi = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('function'),
      parameters: Type.Array(abiValue, { maxItems: 64 }),
      results: Type.Array(abiValue, { maxItems: 16 }),
    },
    strict,
  ),
  Type.Object({ kind: Type.Literal('memory'), ...limits }, strict),
  Type.Object(
    {
      kind: Type.Literal('table'),
      element: Type.Union([Type.Literal('funcref'), Type.Literal('externref')]),
      ...limits,
    },
    strict,
  ),
  Type.Object({ kind: Type.Literal('global'), value: abiValue, mutable: Type.Boolean() }, strict),
]);
const declarations = Type.Object(
  {
    name,
    parameters: Type.Array(Type.Object({ type: primitive, optional: Type.Boolean() }, strict), {
      maxItems: 64,
    }),
    returns: primitive,
  },
  strict,
);
const binding = Type.Object(
  {
    module: path,
    crate: path,
    target: path,
    sourceRevision: fingerprint,
    wasm: Type.Union([path, Type.Null()]),
    imports: Type.Array(Type.Object({ module: name, name, signature: abi }, strict), {
      maxItems: 4096,
    }),
    exports: Type.Array(Type.Object({ name, signature: abi }, strict), { maxItems: 4096 }),
    declarations: Type.Array(declarations, { maxItems: 512 }),
    mappings: Type.Array(Type.Object({ rust: name, js: name }, strict), {
      minItems: 1,
      maxItems: 512,
    }),
  },
  strict,
);
const unknown = Type.Object({ file: path, reason: name }, strict);
const snapshot = Type.Object(
  {
    version: Type.Literal(1),
    revision: fingerprint,
    bindings: Type.Array(binding, { maxItems: 32 }),
    unknown: Type.Array(unknown, { maxItems: 4096 }),
  },
  strict,
);
export type WasmInterfaceSnapshot = Static<typeof snapshot>;
type Declaration = Static<typeof declarations>;
type Binding = Static<typeof binding>;
type Primitive = (typeof primitives)[number];

const label = (value: string, max: number) =>
  !!value && value.length <= max && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value);
const portable = (value: string) =>
  label(value, 512) &&
  !value.startsWith('/') &&
  value.split('/').every((part) => /^[\w@+-][\w@.+-]*$/u.test(part));

function byName(a: { name: string }, b: { name: string }) {
  return a.name < b.name ? -1 : a.name === b.name ? 0 : 1;
}

function namedType(node: ts.TypeNode | undefined) {
  const type = node && ts.tokenToString(node.kind);
  if (type && primitives.includes(type as Primitive)) return type as Primitive;
  if (node && ts.isLiteralTypeNode(node) && node.literal.kind === ts.SyntaxKind.NullKeyword)
    return 'null';
}

function declarationSignature(node: ts.FunctionDeclaration): Declaration | undefined {
  if (!node.name || node.typeParameters || node.parameters.length > 64) return;
  const parameters: Declaration['parameters'] = [];
  for (const param of node.parameters) {
    const type = namedType(param.type);
    if (
      !ts.isIdentifier(param.name) ||
      param.name.text === 'this' ||
      !type ||
      param.dotDotDotToken ||
      param.initializer ||
      param.modifiers?.length ||
      (parameters.at(-1)?.optional && !param.questionToken)
    )
      return;
    parameters.push({ type, optional: !!param.questionToken });
  }
  const returns = namedType(node.type);
  if (!returns || node.body) return;
  return { name: node.name.text, parameters, returns };
}

function readDeclarations(file: string, content: string, expected: ReadonlySet<string>) {
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
  const declared = new Map<string, Declaration>();
  let incomplete = false;
  for (const node of source.statements) {
    if (ts.isEmptyStatement(node)) continue;
    const flags = ts.canHaveModifiers(node)
      ? ts.getCombinedModifierFlags(node as ts.Declaration)
      : 0;
    const supported =
      ts.isFunctionDeclaration(node) &&
      flags & ts.ModifierFlags.Export &&
      !(flags & ts.ModifierFlags.Default)
        ? declarationSignature(node)
        : undefined;
    if (supported && expected.has(supported.name) && !declared.has(supported.name))
      declared.set(supported.name, supported);
    else incomplete = true;
  }
  return {
    declarations: [...declared.values()].sort(byName),
    incomplete: incomplete || declared.size !== expected.size,
  };
}

export async function snapshotWasmInterfaces(root: string): Promise<WasmInterfaceSnapshot> {
  const fs = await SrijikaProjectFileSystem.open(root);
  const [web, policy] = await Promise.all([webSnapshot(fs.root), disclosurePolicy(fs.root)]);
  const unknown: WasmInterfaceSnapshot['unknown'] = [...web.unknown],
    bindings: Binding[] = [];
  const childPolicies = new Map<string, ReturnType<typeof disclosurePolicy>>();
  const scoped = (file: string) => {
    const folder = posix.dirname(file);
    if (folder === '.') return Promise.resolve(policy);
    let current = childPolicies.get(folder);
    if (!current) {
      current = disclosurePolicy(fs.resolve(folder));
      childPolicies.set(folder, current);
    }
    return current;
  };
  for (const item of web.bindings) {
    const files = [item.target, item.module, item.declarations, ...(item.wasm ? [item.wasm] : [])];
    const rules = await Promise.all(files.map(scoped));
    const allowed = (value: string) =>
      label(value, 256) &&
      policy.allowsText(value) &&
      rules.every((rule) => rule.allowsText(value));
    if (
      files.some((file, index) => !rules[index]!.allowsPath(posix.basename(file))) ||
      item.exports.some((entry) => !allowed(entry.js) || !allowed(entry.rust))
    ) {
      unknown.push({ file: 'srijika.web-bindings.json', reason: 'withheld-binding' });
      continue;
    }
    const result: Binding = {
      module: item.module,
      crate: item.crate,
      target: item.target,
      sourceRevision: item.revision,
      wasm: item.wasm ?? null,
      imports: [],
      exports: [],
      declarations: [],
      mappings: item.exports
        .map((entry) => ({ ...entry }))
        .sort((a, b) => byName({ name: a.js }, { name: b.js })),
    };
    const issue = (file: string, reason: string) => unknown.push({ file, reason });
    try {
      const { source } = await fs.readText(item.declarations, 2 * 1024 * 1024);
      if (
        (await fs.inspectRegularFile(item.declarations)).nlink !== 1 ||
        digest(source) !== item.sha256.declarations
      )
        throw new Error('Declaration changed.');
      const parsed = readDeclarations(
        item.declarations,
        source,
        new Set(item.exports.map((entry) => entry.js)),
      );
      result.declarations = parsed.declarations;
      if (parsed.incomplete) issue(item.declarations, 'unsupported-declaration');
    } catch {
      issue(item.declarations, 'stale-declaration');
    }
    if (!item.wasm) {
      issue(item.module, 'missing-binary');
    } else {
      try {
        const { data } = await fs.readBytes(item.wasm, 32 * 1024 * 1024);
        if (
          (await fs.inspectRegularFile(item.wasm)).nlink !== 1 ||
          createHash('sha256').update(data).digest('hex') !== item.sha256.wasm
        )
          throw new Error('Binary changed.');
        const binary = readWasmInterface(data);
        result.imports = binary.imports
          .filter((entry) => allowed(entry.name) && allowed(entry.module))
          .sort((a, b) => byName({ name: a.module }, { name: b.module }) || byName(a, b));
        result.exports = binary.exports.filter((entry) => allowed(entry.name)).sort(byName);
        if (
          result.imports.length !== binary.imports.length ||
          result.exports.length !== binary.exports.length
        )
          issue(item.wasm, 'withheld-binary-interface');
      } catch {
        issue(item.wasm, 'unsupported-or-stale-binary');
      }
    }
    bindings.push(result);
  }
  bindings.sort((a, b) => byName({ name: a.module }, { name: b.module }));
  unknown.sort((a, b) =>
    byName({ name: a.file + ':' + a.reason }, { name: b.file + ':' + b.reason }),
  );
  const revision = digest(JSON.stringify([web.revision, policy.revision, bindings, unknown]));
  return { version: 1, revision, bindings, unknown };
}

const unique = (keys: readonly string[]) => new Set(keys).size === keys.length;
const importId = (item: Binding['imports'][number]) => JSON.stringify([item.module, item.name]);

function validateSnapshot(value: unknown): WasmInterfaceSnapshot {
  if (
    !Value.Check(snapshot, value) ||
    !unique(value.bindings.map((row) => row.module)) ||
    !value.bindings.every(
      (row) =>
        [row.module, row.crate, row.target, ...(row.wasm ? [row.wasm] : [])].every(portable) &&
        unique(row.imports.map(importId)) &&
        unique(row.exports.map((entry) => entry.name)) &&
        unique(row.declarations.map((entry) => entry.name)) &&
        unique(row.mappings.map((entry) => entry.js)) &&
        row.declarations.every((entry) => row.mappings.some((item) => item.js === entry.name)) &&
        [
          ...row.imports.flatMap((entry) => [entry.module, entry.name]),
          ...row.exports.map((entry) => entry.name),
          ...row.mappings.flatMap((entry) => [entry.js, entry.rust]),
        ].every((entry) => label(entry, 256)),
    ) ||
    !value.unknown.every((item) => label(item.file, 512) && label(item.reason, 256))
  )
    throw new Error(
      'Invalid WebAssembly interface snapshot. Select a reviewed version 1 baseline.',
    );
  return value;
}

type Status = 'addition' | 'break' | 'compatible' | 'unknown';
export type WasmInterfaceChange = {
  kind: Status;
  module: string;
  surface: 'binding' | 'import' | 'export' | 'declaration' | 'mapping';
  name: string;
  reason: string;
};
const equal = isDeepStrictEqual;

function addedOptional(previous: Declaration, next: Declaration) {
  return (
    previous.returns === next.returns &&
    previous.parameters.length < next.parameters.length &&
    equal(previous.parameters, next.parameters.slice(0, previous.parameters.length)) &&
    next.parameters.slice(previous.parameters.length).every((param) => param.optional)
  );
}

export function compareWasmInterfaces(
  previous: WasmInterfaceSnapshot,
  current: WasmInterfaceSnapshot,
) {
  const before = validateSnapshot(previous),
    after = validateSnapshot(current);
  const unknown = [...before.unknown, ...after.unknown];
  if (!before.bindings.length || !after.bindings.length)
    unknown.push({ file: 'srijika.web-bindings.json', reason: 'missing-binding-snapshot' });
  for (const snapshot of [before, after]) {
    for (const item of snapshot.bindings) {
      if (!item.wasm || item.declarations.length !== item.mappings.length)
        unknown.push({ file: item.module, reason: 'incomplete-binding-interface' });
    }
  }
  const changes: WasmInterfaceChange[] = [];
  const prior = new Map(before.bindings.map((item) => [item.module, item]));
  const live = new Map(after.bindings.map((item) => [item.module, item]));
  for (const module of [...new Set([...prior.keys(), ...live.keys()])].sort()) {
    const left = prior.get(module),
      right = live.get(module);
    const row = (
      kind: Status,
      surface: WasmInterfaceChange['surface'],
      name: string,
      reason: string,
    ) => {
      changes.push({ kind, module, surface, name, reason });
    };
    if (!left || !right) {
      row(
        unknown.length ? 'unknown' : right ? 'addition' : 'break',
        'binding',
        module,
        right ? 'binding-added' : 'binding-removed',
      );
      continue;
    }
    if (left.crate !== right.crate || left.target !== right.target)
      row('unknown', 'binding', module, 'native-target-changed');
    function compare<T>(
      previously: readonly T[],
      currently: readonly T[],
      surface: WasmInterfaceChange['surface'],
      key: (value: T) => string,
      compatible?: (a: T, b: T) => boolean,
    ) {
      const a = new Map(previously.map((value) => [key(value), value]));
      const b = new Map(currently.map((value) => [key(value), value]));
      for (const name of [...new Set([...a.keys(), ...b.keys()])].sort()) {
        const old = a.get(name),
          next = b.get(name);
        if (!old)
          row(
            unknown.length ? 'unknown' : surface === 'import' ? 'break' : 'addition',
            surface,
            name,
            'added',
          );
        else if (!next)
          row(
            unknown.length ? 'unknown' : surface === 'import' ? 'compatible' : 'break',
            surface,
            name,
            'removed',
          );
        else if (!equal(old, next))
          row(compatible?.(old, next) ? 'compatible' : 'break', surface, name, 'signature-changed');
      }
    }
    compare(left.imports, right.imports, 'import', importId);
    compare(left.exports, right.exports, 'export', (value) => value.name);
    compare(
      left.declarations,
      right.declarations,
      'declaration',
      (value) => value.name,
      addedOptional,
    );
    compare(left.mappings, right.mappings, 'mapping', (value) => value.js);
  }
  const status = changes.some((item) => item.kind === 'break')
    ? 'breaking'
    : unknown.length || changes.some((item) => item.kind === 'unknown')
      ? 'unknown'
      : 'compatible';
  return {
    version: 1 as const,
    baseline: before.revision,
    current: after.revision,
    status,
    changes,
    unknown,
  };
}

export async function checkWasmInterfaces(root: string, baseline: string) {
  if (!portable(baseline)) throw new Error('Select a project-relative reviewed baseline.');
  const fs = await SrijikaProjectFileSystem.open(root);
  const policy = await disclosurePolicy(fs.root);
  if (!policy.allowsPath(baseline) || (await fs.inspectRegularFile(baseline)).nlink !== 1)
    throw new Error('Reviewed baseline is unavailable.');
  const previous: unknown = JSON.parse((await fs.readText(baseline, 4 * 1024 * 1024)).source);
  const value = validateSnapshot(previous);
  // A reviewed baseline may have been produced before the current disclosure rules changed.
  if (!policy.allowsText(JSON.stringify(value))) throw new Error('Reviewed baseline is withheld.');
  return compareWasmInterfaces(value, await snapshotWasmInterfaces(fs.root));
}
