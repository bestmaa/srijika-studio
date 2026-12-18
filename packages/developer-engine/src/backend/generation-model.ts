import { createHash } from 'node:crypto';
import type { BackendTarget, BindingPlan } from './binding-plan.js';
import type { BackendIR } from './ir.js';
import type { SourceLocation } from './model.js';

type Capability = BackendIR['requirements']['capabilities'][number];

export interface GeneratedBackendFile {
  path: string;
  content: string;
  sources: readonly string[];
}

export interface GoModuleSource {
  path: string;
  goVersion: string;
}

export type GatewayModes = Readonly<Record<string, 'native' | 'http'>>;
export interface BackendGenerator {
  source?: 'go-module';
  includeOpenApiDigest?: boolean;
  target?: BackendTarget;
  id: string;
  version: 1;
  capabilities: readonly Capability[];
  render(
    ir: BackendIR,
    bindings: BindingPlan,
    source?: GoModuleSource,
    modes?: GatewayModes,
    openApiDigest?: string,
  ): readonly GeneratedBackendFile[];
}

export interface GenerationManifest {
  version: 1;
  generator: string;
  target: BackendTarget;
  revision: string;
  files: { path: string; hash: string; sources: string[] }[];
  locations: Record<string, SourceLocation>;
  checksum: string;
}

export interface GenerationChange {
  path: string;
  kind: 'create' | 'update' | 'remove' | 'unchanged' | 'conflict';
  reason?: string;
}

export interface GenerationPlan {
  directory: string;
  manifest: GenerationManifest;
  changes: GenerationChange[];
  planId: string;
}

export const hash = (data: string) => createHash('sha256').update(data).digest('hex');
export const encode = (data: unknown) => JSON.stringify(data, null, 2) + '\n';
export const limit = 1024 * 1024;
export const manifestName = 'manifest.json';
export const windowsDeviceName = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu;
const capabilities: readonly Capability[] = [
  'actions',
  'gateways',
  'policies',
  'record-locks',
  'transactions',
];

export function validateGeneratorId(id: string): void {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/u.test(id) || windowsDeviceName.test(id))
    throw new Error('Invalid generator ID.');
}

export function validateGenerator(generator: BackendGenerator, ir: BackendIR) {
  validateGeneratorId(generator.id);
  if (generator.version !== 1) throw new Error('Unsupported generator version.');
  if (
    !Array.isArray(generator.capabilities) ||
    generator.capabilities.some((cap: Capability) => !capabilities.includes(cap))
  )
    throw new Error('Unknown generator capabilities.');
  const missing = ir.requirements.capabilities.filter(
    (cap) => !generator.capabilities.includes(cap),
  );
  if (missing.length)
    throw new Error('Unsupported capabilities for ' + generator.id + ': ' + missing.join(', '));
}

export function validatePaths(paths: string[]) {
  if (paths.length > 2048) throw new Error('Too many generated files.');
  let directories = 1;
  const aliases = new Map<string, string>();
  for (const path of [manifestName, ...paths]) {
    if (typeof path !== 'string' || path.length > 220) throw new Error('Invalid output path.');
    const parts = path.split('/');
    if (parts.length > 16) throw new Error('Output path is too deep.');
    let prefix = '';
    for (const [index, part] of parts.entries()) {
      if (
        !/^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127}$/u.test(part) ||
        part.endsWith('.') ||
        windowsDeviceName.test(part)
      )
        throw new Error('Unsafe output path: ' + path);
      prefix += part;
      const directory = index < parts.length - 1;
      const spelling = prefix + (directory ? '/' : '');
      const key = prefix.toLowerCase();
      if (aliases.has(key) && (!directory || aliases.get(key) !== spelling))
        throw new Error('Duplicate or conflicting output path: ' + path);
      if (directory && !aliases.has(key) && ++directories > 4096)
        throw new Error('Too many output directories.');
      aliases.set(key, spelling);
      prefix = spelling;
    }
  }
}

const fieldTypes = {
  uuid: 'string',
  timestamp: 'string',
  text: 'string',
  integer: 'number',
  boolean: 'boolean',
};

export const typescriptGenerator: BackendGenerator = {
  id: 'typescript',
  version: 1,
  capabilities,
  render(ir) {
    return ir.resources.map((resource) => {
      const { id, fields, operations } = resource;
      const row = Object.entries(fields).map(
        ([key, field]) =>
          '  ' +
          JSON.stringify(key) +
          ': ' +
          fieldTypes[field.type] +
          (field.primary || field.required ? '' : ' | null') +
          ';',
      );
      const content = [
        'export interface StoredRow {',
        ...row,
        '}',
        '',
        'export const resource = ' + JSON.stringify(resource, null, 2) + ' as const;',
        '',
      ].join('\n');
      return {
        path: id + '.ts',
        content,
        sources: [
          id,
          ...Object.keys(fields).map((key) => id + '/field/' + key),
          ...Object.keys(operations).map((key) => id + '/operation/' + key),
        ],
      };
    });
  },
};
