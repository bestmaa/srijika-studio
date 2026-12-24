import type { DisclosurePolicy } from './disclosure.js';
import type { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import type { WorkspaceBuildPlanOptions } from './workspace-build-plan.js';

export const matrixFile = 'srijika.cargo-build.json';
export const bindingsFile = 'srijika.web-bindings.json';
export interface CargoBuildTarget {
  id: string;
  platform: 'native' | 'web';
  crate: string;
  target: string;
  triple: string;
  profile: 'dev' | 'release';
  features?: readonly string[];
  defaultFeatures?: boolean;
  flags?: readonly string[];
  generator?: string;
  consumers?: readonly string[];
}
export interface CargoBuildMatrix {
  version: 1;
  compiler: string;
  environment: string;
  targets: readonly CargoBuildTarget[];
}
export interface CargoBuildOptions extends Pick<
  WorkspaceBuildPlanOptions,
  'cache' | 'changed' | 'full'
> {
  platform?: CargoBuildTarget['platform'];
  matrix?: CargoBuildMatrix;
}
export interface CargoBuildStep {
  id: string;
  kind: 'crate' | 'bindings' | 'consumer';
  owner: string;
  crate: string;
  entry: string;
  target: CargoBuildTarget;
  dependencies: string[];
  inputRevision: string;
  output: string;
}
const invalid = () =>
  new Error('Invalid Cargo build matrix. Check target IDs, platform, tool fingerprints and paths.');
const list = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= 64 &&
  value.every((v): v is string => typeof v === 'string' && v.length <= 128) &&
  new Set(value).size === value.length;
function fields(input: object, keys: string[]) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !keys.includes(k))
  )
    throw invalid();
}
export async function readMatrix(fs: FS, options: CargoBuildOptions, policy: DisclosurePolicy) {
  let matrix = options.matrix;
  if (matrix === undefined) {
    if ((await fs.inspectRegularFile(matrixFile)).nlink !== 1 || !policy.allowsPath(matrixFile))
      throw invalid();
    const source = (await fs.readText(matrixFile, 65536)).source;
    try {
      matrix = JSON.parse(source) as CargoBuildMatrix;
    } catch {
      throw invalid();
    }
  }
  fields(matrix, ['version', 'compiler', 'environment', 'targets']);
  const token = (s: string) =>
    typeof s === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.+-]{0,127}$/.test(s) && policy.allowsText(s);
  const path = (s: string) => typeof s === 'string' && s.length <= 512 && policy.allowsPath(s);
  if (
    matrix.version !== 1 ||
    !token(matrix.compiler) ||
    !token(matrix.environment) ||
    !Array.isArray(matrix.targets) ||
    !matrix.targets.length ||
    matrix.targets.length > 16
  )
    throw invalid();
  const ids = new Set<string>();
  let directories = 0;
  for (const row of matrix.targets as readonly CargoBuildTarget[]) {
    fields(row, [
      'id',
      'platform',
      'crate',
      'target',
      'triple',
      'profile',
      'features',
      'defaultFeatures',
      'flags',
      'generator',
      'consumers',
    ]);
    if (
      !token(row.id) ||
      ids.has(row.id) ||
      !path(row.crate) ||
      !path(row.target) ||
      !token(row.triple) ||
      !['dev', 'release'].includes(row.profile) ||
      !['native', 'web'].includes(row.platform) ||
      (row.platform === 'web') !== row.triple.startsWith('wasm32-') ||
      (row.features !== undefined && (!list(row.features) || !row.features.every(token))) ||
      (row.flags !== undefined &&
        (!list(row.flags) ||
          !row.flags.every((f) => /^[+\w=.,:-]{1,128}$/u.test(f) && policy.allowsText(f)))) ||
      (row.defaultFeatures !== undefined && typeof row.defaultFeatures !== 'boolean')
    )
      throw invalid();
    ids.add(row.id);
    if (row.platform === 'native' && (row.generator !== undefined || row.consumers !== undefined))
      throw invalid();
    if (
      row.platform === 'web' &&
      (!row.generator ||
        !token(row.generator) ||
        (row.consumers !== undefined && (!list(row.consumers) || !row.consumers.every(path))))
    )
      throw invalid();
    if ((directories += row.consumers?.length ?? 0) > 64) throw invalid();
    for (const consumer of row.consumers ?? []) await fs.inspectDirectory(consumer);
  }
  if (
    options.platform !== undefined &&
    !(matrix.targets as readonly CargoBuildTarget[]).some((t) => t.platform === options.platform)
  )
    throw invalid();
  if (options.cache !== undefined && options.cache !== 'off' && options.cache !== 'local')
    throw invalid();
  return matrix;
}
