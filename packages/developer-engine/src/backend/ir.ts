import type { BackendTarget } from './binding-plan.js';
import { inspectBackendProject } from './compiler.js';
import { gatewayFile, type GatewayContract } from './gateway-contract.js';
import { errors, scalars, type BackendIR, type IRResource } from './ir-schema.js';
import { actionId, parseBackendIR, requirements, successStatus } from './ir-validation.js';
import {
  orderedResources,
  type BackendDiagnostic,
  type BackendModel,
  type SourceLocation,
} from './model.js';

export { backendIRSchema, type BackendIR } from './ir-schema.js';
export { parseBackendIR, checkIRBindings } from './ir-validation.js';

export function createBackendIR(
  model: BackendModel,
  contracts: ReadonlyMap<string, GatewayContract> = new Map(),
): BackendIR {
  if (model.version !== 1) throw new Error('Unsupported backend model version.');
  const resources: IRResource[] = orderedResources(model.resources).map(
    ({ id, fields, operations }) => ({
      id,
      fields: structuredClone(fields),
      operations: Object.fromEntries(
        Object.entries(operations).map(([name, op]) => {
          const action = actionId(id, name);
          const input =
            op.input &&
            Object.fromEntries(
              Object.entries(op.input).map(([key, f]) => [
                key,
                { type: f.type, ...(f.required !== undefined && { required: f.required }) },
              ]),
            );
          return [
            name,
            {
              method: op.method,
              path: op.path,
              policy: op.policy,
              success: successStatus(name),
              ...(action && { action }),
              ...(input && { input }),
            },
          ];
        }),
      ),
    }),
  );
  const gateways = Object.fromEntries(
    Array.from(contracts, ([id, g]) => [
      id,
      {
        operations: [...g.operations].sort(),
        input: { ...g.input },
        output: { ...g.output },
        concurrency: g.concurrency,
        timeoutMs: g.timeoutMs,
      },
    ]),
  );
  return parseBackendIR({
    kind: 'srijika.backend',
    version: 1,
    scalars: { ...scalars },
    errors: { ...errors },
    resources,
    gateways,
    requirements: requirements(resources, gateways),
  });
}

// Sort object keys by code unit, independent of the host locale.
export function serializeBackendIR(ir: BackendIR): string {
  const value = parseBackendIR(ir);
  const canonical = {
    ...value,
    resources: orderedResources(value.resources),
    gateways: Object.fromEntries(
      Object.entries(value.gateways).map(([id, g]) => [
        id,
        { ...g, operations: [...g.operations].sort() },
      ]),
    ),
    requirements: requirements(value.resources, value.gateways),
  };
  return JSON.stringify(canonical, (_key, entry: unknown): unknown => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    const record = entry as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, record[key]]),
    );
  });
}

interface BackendIRResult {
  ir: BackendIR | null;
  locations: Record<string, SourceLocation>;
  diagnostics: BackendDiagnostic[];
}

export async function inspectBackendIR(
  root: string,
  target: BackendTarget = 'typescript',
): Promise<BackendIRResult> {
  const { result, gateways } = await inspectBackendProject(root, target);
  if (!result.model) return { ir: null, locations: {}, diagnostics: result.diagnostics };
  const { locations } = result.model;
  try {
    return { ir: createBackendIR(result.model, gateways), locations, diagnostics: [] };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid backend IR.';
    const location = locations[message.split(':')[0]!] ?? {
      file: gatewayFile,
      start: 0,
      end: 0,
      line: 1,
      column: 1,
    };
    return { ir: null, locations, diagnostics: [{ ...location, code: 'backend/ir', message }] };
  }
}
