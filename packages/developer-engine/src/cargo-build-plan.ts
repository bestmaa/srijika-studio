import { digest } from './backend/impact.js';
import { projectIdentity } from './artifact-store.js';
import { discoverCargoTargets, type CargoCrate } from './cargo-targets.js';
import {
  readMatrix,
  matrixFile,
  bindingsFile,
  type CargoBuildOptions,
  type CargoBuildStep,
} from './cargo-build-matrix.js';
import { disclosurePolicy } from './disclosure.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import { buildInputs, validatedPaths } from './workspace-build-plan.js';

const hash = (...values: unknown[]) => digest(JSON.stringify(values));
const invalid = () =>
  new Error('Check the Cargo target, dependency graph and declared consumer roots.');
const stale = () => new Error('Workspace inputs changed. Review a fresh Cargo build plan.');
const under = (root: string, path: string) => path.startsWith(root + '/');
export async function prepareCargoBuild(root: string, requested: CargoBuildOptions) {
  const options = structuredClone(requested);
  const changed = validatedPaths(options);
  const fs = await FS.open(root);
  const policy = await disclosurePolicy(fs.root);
  const checkout = await projectIdentity(fs);
  const matrix = await readMatrix(fs, options, policy);
  const source = await buildInputs(fs);
  const report = await discoverCargoTargets(fs.root);
  if (report.unknown.some((i) => i.reason === 'disclosure')) throw invalid();
  const packages = new Map(report.crates.map((c) => [c.id, c]));
  const cargo = new Set(report.crates.flatMap((c) => c.inputs));
  const ui = new Set(matrix.targets.flatMap((t) => t.consumers ?? []));
  const consumerPolicies = await Promise.all(
    [...ui].map((dir) => disclosurePolicy(fs.resolve(dir))),
  );
  const policies = [policy, ...consumerPolicies];
  for (const consumer of ui) {
    if (
      !policies.every((p) => p.allowsText(consumer)) ||
      [...cargo].some((file) => under(consumer, file)) ||
      ![...source.hashes.keys()].some((file) => under(consumer, file))
    )
      throw invalid();
  }
  const consumerFile = (file: string) => [...ui].some((dir) => under(dir, file));
  const global = (file: string) =>
    !cargo.has(file) && !consumerFile(file) && file !== bindingsFile && file !== matrixFile;
  const fallback =
    !!report.unknown.length ||
    changed.some((file) => !source.hashes.has(file) || global(file) || file === matrixFile);
  const full = !!options.full || !changed.length || fallback;
  const cache = report.unknown.length ? 'off' : (options.cache ?? 'off');
  const common = hash(
    'cargo-build-v1',
    checkout,
    matrix.compiler,
    matrix.environment,
    process.platform,
    process.arch,
    policies.map((p) => p.revision),
    [...source.hashes].filter(([file]) => global(file)),
    report.unknown.length ? source.revision : null,
  );
  const steps: CargoBuildStep[] = [];
  const selected = matrix.targets.filter(
    (t) => !options.platform || options.platform === t.platform,
  );
  for (const target of selected) {
    if (
      !policies.every((p) =>
        [
          target.id,
          target.triple,
          target.generator ?? '',
          ...(target.flags ?? []),
          ...(target.features ?? []),
          matrix.environment,
          matrix.compiler,
        ].every(p.allowsText),
      )
    )
      throw invalid();
    const top = packages.get(target.crate);
    const entry = top?.targets.find((t) => t.file === target.target);
    if (
      !top ||
      !entry ||
      !['lib', 'bin'].includes(entry.kind) ||
      (target.platform === 'web' && (!entry.types.includes('cdylib') || entry.kind !== 'lib')) ||
      target.features?.some((feature) => !Object.hasOwn(top.features, feature))
    )
      throw invalid();
    const enabled = new Set(target.features);
    if (target.defaultFeatures !== false && Object.hasOwn(top.features, 'default'))
      enabled.add('default');
    for (const key of enabled)
      for (const next of top.features[key] ?? [])
        if (Object.hasOwn(top.features, next)) enabled.add(next);
    if (entry.requiredFeatures.some((f) => !enabled.has(f))) throw invalid();
    const base = hash(
      common,
      target.id,
      target.platform,
      target.triple,
      target.profile,
      target.crate,
      target.target,
      target.flags ?? [],
      [...enabled].sort(),
      target.defaultFeatures !== false,
      report.crates.map((crate) => [crate.id, source.hashes.get(crate.id)]),
    );
    const jobs = new Map<string, CargoBuildStep>(),
      visiting = new Set<string>(),
      inputs = new Set<string>();
    function add(
      kind: CargoBuildStep['kind'],
      owner: string,
      crate: string,
      file: string,
      deps: CargoBuildStep[],
      revision: string,
    ) {
      const id = target.id + '/' + kind + '/' + owner;
      const inputRevision = hash(
        base,
        id,
        crate,
        file,
        revision,
        deps.map((d) => [d.id, d.inputRevision]),
      );
      const output = '.srijika/artifacts/cache/' + inputRevision;
      if (!policies.every((p) => p.allowsPath(output) && p.allowsText(id))) throw invalid();
      const step = {
        id,
        kind,
        owner,
        crate,
        entry: file,
        target,
        dependencies: deps.map((d) => d.id),
        inputRevision,
        output,
      };
      jobs.set(id, step);
      return step;
    }
    const done = new Map<string, CargoBuildStep>();
    function visit(crate: CargoCrate): CargoBuildStep {
      const ready = done.get(crate.id);
      if (ready) return ready;
      if (visiting.has(crate.id)) throw invalid();
      visiting.add(crate.id);
      const file =
        crate === top ? target.target : crate.targets.find((t) => t.kind === 'lib')?.file;
      if (!file) throw invalid();
      const deps = new Set<CargoBuildStep>();
      for (const dep of crate.dependencies) {
        if (dep.kind === 'dev' || !dep.crate) continue;
        const child = packages.get(dep.crate);
        if (!child) throw invalid();
        deps.add(visit(child));
      }
      for (const file of crate.inputs) inputs.add(file);
      const step = add(
        'crate',
        crate.id,
        crate.id,
        file,
        [...deps],
        hash(
          crate.revision,
          crate.inputs.map((path) => [path, source.hashes.get(path)]),
        ),
      );
      visiting.delete(crate.id);
      done.set(crate.id, step);
      return step;
    }
    const main = visit(top);
    const rebuild = full || changed.some((file) => inputs.has(file));
    if (target.platform === 'web') {
      const bindingChanged = rebuild || changed.includes(bindingsFile);
      const consumers =
        target.consumers?.filter(() => bindingChanged || changed.some(consumerFile)) ?? [];
      if (!bindingChanged && !consumers.length) continue;
      const binding = add(
        'bindings',
        top.id,
        top.id,
        target.target,
        [main],
        hash(target.generator, source.hashes.get(bindingsFile)),
      );
      for (const dir of consumers) {
        const revision = hash([...source.hashes].filter(([file]) => consumerFile(file)));
        add('consumer', dir, top.id, target.target, [binding], revision);
      }
    } else if (!rebuild) continue;
    steps.push(...jobs.values());
  }
  if (steps.length > 256) throw new Error('Select a smaller Cargo build matrix.');
  const plan = {
    version: 1 as const,
    planId: hash(
      'cargo-plan-v1',
      checkout,
      report.revision,
      source.revision,
      matrix,
      changed,
      options.platform,
      full,
      cache,
      steps,
    ),
    compiler: matrix.compiler,
    environment: matrix.environment,
    cache,
    mode: full ? ('full' as const) : ('affected' as const),
    fallback,
    unknown: report.unknown,
    steps,
  };
  async function assertFresh() {
    const latest = await FS.open(fs.root);
    if (
      (await projectIdentity(latest)) !== checkout ||
      (await buildInputs(latest)).revision !== source.revision ||
      (await disclosurePolicy(fs.root)).revision !== policy.revision
    )
      throw stale();
  }
  await assertFresh();
  return { plan, fs, assertFresh };
}
export async function planCargoBuild(root: string, options: CargoBuildOptions = {}) {
  return (await prepareCargoBuild(root, options)).plan;
}
