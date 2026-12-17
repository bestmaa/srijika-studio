import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { SourceScan } from './impact-source.js';
import { traceRust } from './rust-analyzer.js';
import { rustOptions } from './rust-options.js';
import { readRustWorkspace } from './rust-workspace.js';

type Source = SourceScan['files'][number];
type Reference = Source['imports'][number];

const uncertain: Record<string, string> = {
  'backend/unresolved': 'Unresolved Rust dependency',
  'backend/ambiguous': 'Ambiguous Rust dependency',
  'backend/rust-edge': 'Unresolved Rust expansion',
  'backend/rust-cfg': 'Unresolved Rust configuration',
  'backend/syntax': 'Rust syntax limits dependency analysis',
  'backend/unsupported': 'Unsupported Rust syntax',
};

export async function rustImpact(fs: SrijikaProjectFileSystem): Promise<SourceScan> {
  const inputs: string[] = [];
  const input = (path: string, source: string) => {
    inputs.push(path + ':' + createHash('sha256').update(source).digest('hex'));
  };
  const [workspace, options] = await Promise.all([
    readRustWorkspace(fs, { input, tests: true }),
    rustOptions(fs, input),
  ]);
  const files = new Map<string, Source>();
  const seen = new Set<string>();
  function add(file: string, ref: Reference) {
    const source = files.get(file);
    if (!source || ref.path === file) return;
    const key = JSON.stringify([file, ref.line, ref.column, ref.path]);
    if (seen.has(key)) return;
    if (seen.size >= 65536) throw new Error('Too many Rust graph references.');
    seen.add(key);
    source.imports.push(ref);
  }

  // Cargo integration tests link the regular library. Unit tests compile a separate
  // cfg(test) library, which may replace whole modules behind cfg(not(test)).
  const testRoots = workspace.crates.map((crate) => posix.join(crate.root, 'tests') + '/');
  const integration = new Set(
    workspace.sources
      .map((s) => s.path)
      .filter((path) => testRoots.some((root) => path.startsWith(root))),
  );
  const units = workspace.sources.filter((source) => !integration.has(source.path));
  const profiles = [{ ...workspace, cfg: options.cfg }];
  if (units.length && !options.cfg.has('test')) {
    const crates = workspace.crates.map((crate) => ({
      ...crate,
      entries: crate.entries.filter((path) => !integration.has(path)),
    }));
    profiles.push({ sources: units, crates, cfg: new Set([...options.cfg, 'test']) });
  }
  for (const profile of profiles) {
    const { cfg } = profile;
    const { active, syntax, report, explicit, modules } = traceRust(
      profile,
      { ...options, cfg },
      integration,
    );
    for (const source of active) {
      const file: Source = files.get(source.path) ?? { ...source, imports: [] };
      if (cfg.has('test') || integration.has(file.path)) {
        const tests = syntax.get(file.path)!.items.filter((item) => item.test);
        if (tests.length)
          file.tests = tests.map(({ name, scope, location: { line, column } }) => ({
            name: [...scope, name].join('::'),
            line,
            column,
          }));
      }
      files.set(file.path, file);
    }
    for (const dependency of report.dependencies) {
      const {
        location: { file, line, column },
        target,
      } = dependency;
      if (target.kind !== 'local') continue;
      const reason = explicit.has(dependency)
        ? 'Explicit Rust dependency'
        : modules.has(dependency)
          ? 'Declares Rust module'
          : 'Rust source reference';
      add(file, { line, column, path: target.path, reason });
    }
    for (const { code, file, line, column } of report.diagnostics) {
      const reason = uncertain[code];
      if (reason) add(file, { line, column, reason });
    }
  }
  return {
    files: workspace.sources.flatMap(({ path }) => files.get(path) ?? []),
    inputs: inputs.sort(),
  };
}
