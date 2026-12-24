import { createHash } from 'node:crypto';
import ts from 'typescript';
import { discoverCargoTargets, type CargoCrate, type CargoUnknown } from './cargo-targets.js';
import { disclosurePolicy, type DisclosurePolicy } from './disclosure.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { digest, sourceAt } from './backend/impact.js';

export const webManifest = 'srijika.web-bindings.json';
export interface WebBinding {
  crate: string;
  target: string;
  revision: string;
  module: string;
  declarations: string;
  wasm?: string;
  exports: { rust: string; js: string }[];
  sha256: { module: string; declarations: string; wasm?: string };
}
export type WebEvidence = {
  name: string;
  alias: string;
  source: ReturnType<typeof sourceAt>;
  module: ReturnType<typeof sourceAt>;
  declaration: ReturnType<typeof sourceAt>;
};
const fail = (reason: string): never => {
  throw new Error(reason);
};
const identifier = /^[A-Za-z_$][\w$]{0,127}$/;
function portable(file: string, policy: Pick<DisclosurePolicy, 'allowsPath'>) {
  return (
    typeof file === 'string' &&
    file.length <= 512 &&
    policy.allowsPath(file) &&
    file.split('/').every((s) => /^[\w@+-][\w@.+-]*$/.test(s) && s !== 'node_modules')
  );
}

function exportLines(path: string, source: string) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  if ((file as ts.SourceFile & { parseDiagnostics: readonly unknown[] }).parseDiagnostics.length)
    fail('syntax');
  const names = new Map<string, number>();
  function add(id: ts.Identifier) {
    if (names.has(id.text)) fail('ambiguous');
    names.set(id.text, file.getLineAndCharacterOfPosition(id.getStart()).line + 1);
  }
  for (const stmt of file.statements) {
    if (
      ts.isExportDeclaration(stmt) &&
      !stmt.moduleSpecifier &&
      !stmt.isTypeOnly &&
      stmt.exportClause &&
      ts.isNamedExports(stmt.exportClause)
    ) {
      for (const item of stmt.exportClause.elements)
        if (!item.isTypeOnly && ts.isIdentifier(item.name)) add(item.name);
    }
    if (!ts.canHaveModifiers(stmt)) continue;
    const flags = ts.getCombinedModifierFlags(stmt as ts.Declaration);
    if (!(flags & ts.ModifierFlags.Export) || flags & ts.ModifierFlags.Default) continue;
    if (ts.isFunctionDeclaration(stmt) && stmt.name) add(stmt.name);
    if (ts.isVariableStatement(stmt))
      for (const item of stmt.declarationList.declarations)
        if (ts.isIdentifier(item.name)) add(item.name);
  }
  return names;
}

function mappedExports(
  binding: WebBinding,
  crate: CargoCrate,
  js: Map<string, number>,
  decl: Map<string, number>,
  policy: Pick<DisclosurePolicy, 'allowsText'>,
) {
  const target = crate.targets.find((t) => t.file === binding.target);
  if (
    !target ||
    !Array.isArray(binding.exports) ||
    !binding.exports.length ||
    binding.exports.length > 512
  )
    return fail('target');
  const seen = new Set<string>();
  return binding.exports.map(({ rust, js: alias }) => {
    if (
      typeof rust !== 'string' ||
      typeof alias !== 'string' ||
      !identifier.test(rust) ||
      !identifier.test(alias) ||
      !policy.allowsText(rust) ||
      !policy.allowsText(alias) ||
      seen.has(alias)
    )
      fail('names');
    seen.add(alias);
    const exports = target.exports.filter((e) => e.name === rust && e.web && e.exported === alias);
    const line = js.get(alias),
      typeLine = decl.get(alias);
    if (exports.length !== 1 || !exports[0] || !line || !typeLine) return fail('mapping');
    return {
      name: rust,
      alias,
      source: sourceAt(exports[0].file, exports[0].line),
      module: sourceAt(binding.module, line),
      declaration: sourceAt(binding.declarations, typeLine),
    };
  });
}

// Honor child policies even for explicitly listed artifacts under build directories.
async function webPolicy(fs: SrijikaProjectFileSystem) {
  const root = await disclosurePolicy(fs.root);
  const seen = new Map<string, DisclosurePolicy | null>();
  const active = [{ prefix: '', policy: root }];
  async function include(path: string) {
    const dirs = path.split('/').slice(0, -1);
    if (dirs.length > 24) fail('limit');
    let prefix = '';
    for (const part of dirs) {
      prefix += part + '/';
      if (seen.has(prefix)) continue;
      if (seen.size >= 4096) fail('limit');
      const child = (await fs.isRegularFile(prefix + 'srijika.disclosure.json'))
        ? await disclosurePolicy(fs.resolve(prefix))
        : null;
      seen.set(prefix, child);
      if (child) {
        if (active.length >= 64) fail('limit');
        active.push({ prefix, policy: child });
      }
    }
  }
  const revision = () => digest(JSON.stringify(active.map((x) => [x.prefix, x.policy.revision])));
  const allowsPath = (file: string) =>
    active.every(
      ({ prefix, policy }) =>
        !file.startsWith(prefix) || policy.allowsPath(file.slice(prefix.length)),
    );
  const allowsText = (text: string) => active.every((x) => x.policy.allowsText(text));
  return { include, revision, allowsPath, allowsText };
}
export async function webSnapshot(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root),
    policy = await webPolicy(fs);
  const cargo = await discoverCargoTargets(fs.root);
  const unknown: CargoUnknown[] = [...cargo.unknown],
    bindings: WebBinding[] = [],
    evidence: WebEvidence[] = [];
  const hashes = [cargo.revision, policy.revision()];
  const seen = new Set<string>();
  let total = 0;
  async function input(file: string, max: number, expected?: string) {
    if (!portable(file, policy)) fail('path');
    await policy.include(file);
    if (!policy.allowsPath(file) || (await fs.inspectRegularFile(file)).nlink !== 1) fail('path');
    const { data, size } = await fs.readBytes(file, max);
    if ((total += size) > 48 * 1024 * 1024) fail('limit');
    const hash = createHash('sha256').update(data).digest('hex');
    hashes.push(file + ':' + hash);
    if (file !== webManifest && hash !== expected) fail('digest');
    return data;
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true });
    const parsed = JSON.parse(text.decode(await input(webManifest, 128 * 1024))) as {
      version: number;
      bindings: WebBinding[];
    };
    if (
      parsed.version !== 1 ||
      !Array.isArray(parsed.bindings) ||
      !parsed.bindings.length ||
      parsed.bindings.length > 32
    )
      fail('version');
    for (const row of parsed.bindings) {
      const crate = cargo.crates.find((c) => c.id === row.crate);
      if (!crate || crate.revision !== row.revision) return incomplete('stale-crate');
      for (const path of [
        row.module,
        row.declarations,
        ...(row.wasm === undefined ? [] : [row.wasm]),
      ]) {
        if (!portable(path, policy) || seen.has(path.toLowerCase())) fail('path');
        seen.add(path.toLowerCase());
      }
      if (!/\.[cm]?js$/.test(row.module) || !/\.d\.[cm]?ts$/.test(row.declarations)) fail('path');
      if (row.wasm) {
        if (!row.wasm.endsWith('.wasm')) fail('path');
        await input(row.wasm, 32 * 1024 * 1024, row.sha256.wasm);
      }
      const js = exportLines(
        row.module,
        text.decode(await input(row.module, 2 * 1024 * 1024, row.sha256.module)),
      );
      const decl = exportLines(
        row.declarations,
        text.decode(await input(row.declarations, 2 * 1024 * 1024, row.sha256.declarations)),
      );
      const entries = mappedExports(row, crate, js, decl, policy);
      if (evidence.length + entries.length > 1024) fail('limit');
      evidence.push(...entries);
      bindings.push({
        crate: row.crate,
        target: row.target,
        revision: row.revision,
        module: row.module,
        declarations: row.declarations,
        ...(row.wasm ? { wasm: row.wasm } : {}),
        exports: entries.map((e) => ({ rust: e.name, js: e.alias })),
        sha256: {
          module: row.sha256.module,
          declarations: row.sha256.declarations,
          ...(row.wasm ? { wasm: row.sha256.wasm! } : {}),
        },
      });
    }
  } catch (error) {
    return incomplete(
      error instanceof Error &&
        [
          'digest',
          'syntax',
          'ambiguous',
          'target',
          'names',
          'mapping',
          'limit',
          'version',
        ].includes(error.message)
        ? 'binding-' + error.message
        : 'missing-or-invalid-binding',
    );
  }
  return result();
  function incomplete(reason: string) {
    bindings.length = 0;
    evidence.length = 0;
    unknown.push({ file: webManifest, reason });
    return result();
  }
  function result() {
    return {
      version: 1 as const,
      bindings,
      unknown,
      evidence,
      policy,
      rust: cargo.crates.flatMap((c) => c.targets.flatMap((t) => t.exports.filter((e) => e.web))),
      revision: digest(JSON.stringify([hashes, unknown, policy.revision()])),
    };
  }
}

export async function readWebBindings(root: string) {
  const { version, bindings, unknown } = await webSnapshot(root);
  return { version, bindings, unknown };
}
