import type { BindingPlan } from './binding-plan.js';

export const fieldTypes = ['uuid', 'text', 'integer', 'boolean', 'timestamp'] as const;
export type FieldType = (typeof fieldTypes)[number];

export interface BackendField {
  type: FieldType;
  primary?: boolean;
  required?: boolean;
  writable?: boolean;
  private?: boolean;
  unique?: boolean;
  filter?: boolean;
  sort?: boolean;
  references?: string;
}

export interface BackendOperation {
  policy: string;
  input?: Record<string, Pick<BackendField, 'type' | 'required'>>;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
}

export interface BackendResource {
  id: string;
  file: string;
  fields: Record<string, BackendField>;
  operations: Record<string, BackendOperation>;
}

export interface SourceLocation {
  file: string;
  start: number;
  end: number;
  line: number;
  column: number;
}

export interface BackendDiagnostic extends SourceLocation {
  code: string;
  message: string;
}

export interface BackendModel {
  bindings?: BindingPlan;
  version: 1;
  resources: BackendResource[];
  locations: Record<string, SourceLocation>;
  dependencies: { from: string; to: string }[];
}

export interface BackendCompileResult {
  model: BackendModel | null;
  diagnostics: BackendDiagnostic[];
}

export function orderedResources<T extends { id: string }>(items: readonly T[]) {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
