import { posix } from 'node:path';
import type { Module } from './rust-modules.js';
import type { RustItem, RustRef } from './rust-syntax.js';

type Result =
  | { kind: 'local'; module: Module; symbol: boolean }
  | { kind: 'external' }
  | { kind: 'uncertain' | 'missing' | 'private'; message: string; module?: Module };

function root(module: Module) {
  while (module.parent) module = module.parent;
  return module;
}
function descendant(from: Module, to: Module) {
  for (let current: Module | undefined = from; current; current = current.parent)
    if (current === to) return true;
  return false;
}
function visible(from: Module, container: Module, vis: RustItem['visibility']) {
  switch (vis) {
    case 'public':
      return true;
    case 'crate':
      return root(container) === root(from);
    case 'super':
      return descendant(from, container.parent ?? container);
    case 'private':
      return descendant(from, container);
  }
}

export function rustResolver(roots: Map<string, Module>) {
  const cache = new Map<RustRef, Result>();
  const active = new Set<RustRef>();
  function resolve(from: Module, ref: RustRef): Result {
    const known = cache.get(ref);
    if (known) return known;
    if (active.has(ref) || active.size > 64)
      return { kind: 'missing', message: 'Cyclic or excessively deep Rust import alias.' };
    active.add(ref);
    const result = walk(from, ref);
    active.delete(ref);
    cache.set(ref, result);
    return result;
  }
  function walk(from: Module, ref: RustRef): Result {
    const [first, ...rest] = ref.segments;
    if (!first) return { kind: 'uncertain', message: 'Cannot infer a local dependency.' };
    let current = from;
    if (first === 'crate') current = root(from);
    else if (first === 'self') current = from;
    else if (first === 'super') {
      if (!from.parent) return { kind: 'missing', message: 'super escapes the crate root.' };
      current = from.parent;
    } else {
      const local = from.members.get(first);
      const global = root(from).members.get(first);
      const absolute = ref.absolute === true;
      const dep =
        from.crate.dependencies.get(first) ??
        (first === from.crate.name ? posix.join(from.crate.root, 'src/lib.rs') : undefined);
      if (!absolute && local && (!('alias' in local) || local.alias !== ref)) rest.unshift(first);
      else if (dep) {
        const linked = roots.get(dep);
        if (!linked)
          return { kind: 'missing', message: 'Cannot resolve the library for ' + first + '.' };
        current = linked;
      } else if (
        !absolute &&
        (first === 'features' ||
          first === 'shared' ||
          (global && (!('alias' in global) || global.alias !== ref)))
      ) {
        current = root(from);
        rest.unshift(first);
      } else return { kind: 'external' };
    }
    for (const [index, key] of rest.entries()) {
      if (key === 'super') {
        if (!current.parent) return { kind: 'missing', message: 'super escapes the crate root.' };
        current = current.parent;
        continue;
      }
      if (key === '*')
        return {
          kind: 'uncertain',
          message: 'A wildcard can expose multiple local owners.',
          module: current,
        };
      const member = current.members.get(key);
      if (!member)
        return {
          kind: 'missing',
          message: 'Cannot find ' + key + ' in this Rust module.',
          module: current,
        };
      if (!visible(from, current, member.visibility))
        return {
          kind: 'private',
          message: 'The Rust binding ' + key + ' is private at this use site.',
          module: 'child' in member ? member.child : current,
        };
      if ('external' in member) return { kind: 'external' };
      if ('child' in member) {
        current = member.child;
        continue;
      }
      // Remaining segments of a type or trait path name associated items owned by the type.
      if ('item' in member) return { kind: 'local', module: current, symbol: true };
      const target = resolve(current, member.alias);
      if (target.kind !== 'local') return target;
      if (target.symbol || index === rest.length - 1) {
        // A re-export is a dependency on the facade. Its own edge is checked separately.
        const facade = member.visibility !== 'private' && current !== from;
        return { kind: 'local', module: facade ? current : target.module, symbol: target.symbol };
      }
      current = target.module;
    }
    return { kind: 'local', module: current, symbol: false };
  }
  return resolve;
}
