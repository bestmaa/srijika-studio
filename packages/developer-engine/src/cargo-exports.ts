import { parser } from '@lezer/rust';
import type { SyntaxNode } from '@lezer/common';
import { posix } from 'node:path';
import { children } from './backend/rust-use.js';
import type { CargoCrate, CargoTarget } from './cargo-model.js';
import type { CargoInputs } from './cargo-inputs.js';

const named = new Set([
  'FunctionItem',
  'StructItem',
  'EnumItem',
  'TraitItem',
  'TypeItem',
  'UnionItem',
  'ConstItem',
  'StaticItem',
]);
const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/u;
export function cargoExports(crates: CargoCrate[], scan: CargoInputs) {
  let count = 0,
    bytes = 0;
  for (const crate of crates)
    for (const target of crate.targets) {
      if (target.kind === 'build') continue;
      const visited = new Set<string>();
      visit(target, target.file, posix.dirname(target.file), [], true, 0);
      function visit(
        output: CargoTarget,
        file: string,
        dir: string,
        conditions: string[],
        visible: boolean,
        depth: number,
      ) {
        if (visited.has(file) || depth > 32) {
          scan.issue(file, 'repeated-module');
          return;
        }
        visited.add(file);
        const text = scan.sources.get(file)!;
        if ((bytes += text.length) > 32 * 1024 * 1024) throw new Error('Too much shared source.');
        const tree = parser.parse(text);
        const read = (n: SyntaxNode) => text.slice(n.from, n.to);
        const lines = [0];
        for (const part of text.matchAll(/\r\n?|\n/gu)) lines.push(part.index + part[0].length);
        function lineAt(offset: number) {
          let lo = 0,
            hi = lines.length;
          while (hi - lo > 1) {
            const mid = (lo + hi) >>> 1;
            if (lines[mid]! <= offset) lo = mid;
            else hi = mid;
          }
          return lo + 1;
        }
        tree.iterate({
          enter(node) {
            if (node.type.isError) scan.issue(file, 'syntax');
            if (
              node.name === 'MacroInvocation' &&
              /^include(?:_str|_bytes)?\s*!/u.test(read(node.node))
            )
              scan.issue(file, 'generated-input');
          },
        });
        function walk(
          body: SyntaxNode,
          folder: string,
          inherited: string[],
          exposed: boolean,
          level: number,
        ) {
          if (level > 32) {
            scan.issue(file, 'module-depth');
            return;
          }
          for (const entry of children(body)) {
            const wrapped = entry.name === 'AttributeItem';
            const node = wrapped ? children(entry).at(-1) : entry;
            if (!node) continue;
            const attributes = wrapped
              ? entry.getChildren('Attribute').map((n) => read(n).slice(2, -1).trim())
              : [];
            const cfg = [...inherited];
            for (const attr of attributes) {
              if (/^cfg\s*\(/.test(attr)) {
                if (attr.length > 256 || !/^[\w. ()=",-]+$/u.test(attr) || cfg.length >= 8)
                  scan.issue(file, 'unsupported-condition');
                else cfg.push(attr);
              }
              if (/^cfg_attr\b/u.test(attr)) scan.issue(file, 'conditional-attribute');
            }
            const vis = node.getChild('Vis');
            const pub = !!vis && read(vis) === 'pub';
            const wasm = attributes.find((a) =>
              /^(?:wasm_bindgen::prelude::|wasm_bindgen::)?wasm_bindgen(?:\s*\(|$)/u.test(a),
            );
            if (node.name === 'MacroInvocation') scan.issue(file, 'macro');
            if (node.name === 'UseDeclaration' && pub) scan.issue(file, 're-export');
            if (node.name === 'InnerAttribute' && /\bcfg/u.test(read(node)))
              scan.issue(file, 'conditional-attribute');
            if (node.name !== 'ModItem' && !named.has(node.name)) {
              if (wasm) scan.issue(file, 'binding-attribute');
              continue;
            }
            const key = node.getChild('BoundIdentifier') ?? node.getChild('TypeIdentifier');
            const symbol = key && read(key).replace(/^r#/, '');
            if (!key || !symbol || !identifier.test(symbol)) {
              scan.issue(file, 'identifier');
              continue;
            }
            if (node.name === 'ModItem') {
              const inline = node.getChild('DeclarationList'),
                path = attributes.find((a) => /^path\b/.test(a));
              if (inline) {
                if (path) scan.issue(file, 'module-path');
                else walk(inline, posix.join(folder, symbol), cfg, exposed && pub, level + 1);
                continue;
              }
              const override = path && /^path\s*=\s*"([\w./-]+)"$/.exec(path)?.[1];
              if (
                path &&
                (!override || override.startsWith('/') || override.split('/').includes('..'))
              ) {
                scan.issue(file, 'module-path');
                continue;
              }
              const choices = (
                override
                  ? [posix.join(posix.dirname(file), override)]
                  : [posix.join(folder, symbol + '.rs'), posix.join(folder, symbol, 'mod.rs')]
              ).filter((f) => crate.inputs.includes(f) && f.endsWith('.rs'));
              if (choices.length !== 1) {
                scan.issue(file, 'missing-module');
                continue;
              }
              const next = choices[0]!;
              visit(
                output,
                next,
                override ? posix.dirname(next) : posix.join(folder, symbol),
                cfg,
                exposed && pub,
                level + 1,
              );
              continue;
            }
            if (!pub && wasm) scan.issue(file, 'binding-attribute');
            if (!pub || (!exposed && !wasm)) continue;
            const renamed =
              wasm && /\bjs_name\s*=\s*"?([a-zA-Z_][\w]*)"?(?=\s*[,)]|$)/u.exec(wasm)?.[1];
            if (
              wasm &&
              ((/\bjs_name\b/u.test(wasm) && !renamed) ||
                /\b(?:skip|js_namespace|start)\b/u.test(wasm))
            ) {
              scan.issue(file, 'binding-attribute');
              continue;
            }
            if (++count > 8192) throw new Error('Too many Cargo exports.');
            output.exports.push({
              name: symbol,
              exported: renamed || symbol,
              file,
              line: lineAt(key.from),
              web: !!wasm,
              ...(cfg.length && { cfg }),
            });
          }
        }
        walk(tree.topNode, dir, conditions, visible, depth);
      }
    }
}
