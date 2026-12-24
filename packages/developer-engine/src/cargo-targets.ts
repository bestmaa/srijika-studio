import { digest } from './backend/impact.js';
import { cargoInputs, type CargoInputs } from './cargo-inputs.js';
import { cargoExports } from './cargo-exports.js';
import { cargoPackages } from './cargo-packages.js';
import type { CargoOptions, CargoReport, CargoCrate } from './cargo-model.js';
export type * from './cargo-model.js';

function permitted(crates: CargoCrate[], scan: CargoInputs) {
  const text = JSON.stringify(crates, (_key, value: unknown) => {
    if (typeof value === 'string' && !scan.allows(value))
      throw new Error('Withheld Cargo metadata.');
    return value;
  });
  if (
    crates.some((c) => Object.keys(c.features).some((f) => !scan.allows(f))) ||
    Buffer.byteLength(text) > 4 * 1024 * 1024
  )
    throw new Error('Cargo report unavailable.');
}
async function resolveService(
  scan: CargoInputs,
  crates: CargoCrate[],
  revision: string,
  enrich: NonNullable<CargoOptions['enrich']>,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const targets = crates.flatMap((crate) =>
      crate.targets.map(({ file, name }) => ({ crate: crate.id, file, name })),
    );
    const expiry = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), 2000);
    });
    const result = await Promise.race([enrich({ revision, targets }, controller.signal), expiry]);
    if (
      !result ||
      result.revision !== revision ||
      !Array.isArray(result.exports) ||
      result.exports.length > 1024
    )
      throw new Error();
    const additions = result.exports.map((row) => {
      const crate = crates.find((c) => c.id === row.crate);
      const target = crate?.targets.find((t) => t.file === row.target);
      const { name, exported, file, line, web } = row.item;
      if (
        !target ||
        !crate?.inputs.includes(file) ||
        !file.endsWith('.rs') ||
        ![name, exported].every(
          (n) =>
            typeof n === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(n) && scan.allows(n),
        ) ||
        typeof web !== 'boolean' ||
        !Number.isSafeInteger(line) ||
        line < 1 ||
        line > scan.sources.get(file)!.split('\n').length
      )
        throw new Error();
      return { target, item: { name, exported, file, line, web, source: 'service' as const } };
    });
    for (const { target, item } of additions) {
      if (
        !target.exports.some(
          (e) =>
            e.file === item.file &&
            e.name === item.name &&
            e.exported === item.exported &&
            e.line === item.line,
        )
      )
        target.exports.push(item);
    }
  } catch {
    scan.issue('Cargo.toml', 'service-unavailable');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/** Inspect Cargo targets without executing tools, build scripts or generated code. */
export async function discoverCargoTargets(
  root: string,
  options: CargoOptions = {},
): Promise<CargoReport> {
  try {
    const scan = await cargoInputs(root);
    const crates = cargoPackages(scan);
    cargoExports(crates, scan);
    permitted(crates, scan);
    const revision = scan.revision([...scan.sources.keys()]);
    if (options.enrich)
      await resolveService(
        scan,
        crates,
        digest(JSON.stringify([revision, crates, scan.unknown])),
        options.enrich,
      );
    permitted(crates, scan);
    const unknown = scan.unknown.map((row) =>
      scan.allows(row.file) ? row : { file: '[withheld]', reason: 'disclosure' },
    );
    return {
      version: 1,
      revision: digest(JSON.stringify([revision, crates, unknown])),
      crates,
      unknown,
    };
  } catch {
    throw new Error(
      'Cargo discovery refused. Check manifest syntax, local paths, disclosure rules and scan limits.',
    );
  }
}
