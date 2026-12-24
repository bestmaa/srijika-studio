export interface CargoExport {
  name: string;
  exported: string;
  file: string;
  line: number;
  web: boolean;
  cfg?: string[];
  source?: 'service';
}
export interface CargoTarget {
  name: string;
  kind: 'bin' | 'lib' | 'example' | 'test' | 'bench' | 'build';
  types: string[];
  file: string;
  requiredFeatures: string[];
  exports: CargoExport[];
}
export interface CargoDependency {
  alias: string;
  name: string;
  crate: string | null;
  optional: boolean;
  features: string[];
  kind: 'normal' | 'build' | 'dev';
  cfg: string | null;
  defaultFeatures: boolean;
}
export interface CargoCrate {
  id: string;
  name: string;
  root: string;
  workspace: string | null;
  revision: string;
  features: Record<string, string[]>;
  inputs: string[];
  dependencies: CargoDependency[];
  targets: CargoTarget[];
}
export interface CargoUnknown {
  file: string;
  reason: string;
}
export interface CargoReport {
  version: 1;
  revision: string;
  crates: CargoCrate[];
  unknown: CargoUnknown[];
}
export interface CargoOptions {
  /** A host can resolve additional exports locally from the reviewed target list. */
  enrich?: (
    request: { revision: string; targets: { crate: string; file: string; name: string }[] },
    signal: AbortSignal,
  ) => Promise<{
    revision: string;
    exports: { crate: string; target: string; item: CargoExport }[];
  }>;
}
