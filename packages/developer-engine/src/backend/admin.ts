import type { BackendModel } from './model.js';
import type { Call, RuntimeBindings, Scope } from './operation-types.js';
import { publicContract, type PublicField } from './public-contract.js';

interface AdminField extends PublicField {
  read: boolean;
  write: boolean;
}
interface AdminOperation {
  fields: Record<string, AdminField>;
}
export type AdminResources = Record<string, { operations: Record<string, AdminOperation> }>;
export async function adminCapabilities(
  model: BackendModel,
  bindings: RuntimeBindings,
  actor: unknown,
  withinRecordScope: (call: Call, scope: Scope) => Promise<boolean>,
  resourceId?: string,
  id?: string,
) {
  const contract = publicContract(model);
  const resources: AdminResources = Object.create(null) as AdminResources;
  for (const [resource, spec] of Object.entries(contract.resources)) {
    if (resourceId && resource !== resourceId) continue;
    const operations: Record<string, AdminOperation> = Object.create(null) as Record<
      string,
      AdminOperation
    >;
    for (const [operation, op] of Object.entries(spec.operations)) {
      const call: Call = {
        resource,
        operation,
        actor,
        ...(id && op.path.includes('/:id') && { id }),
      };
      if (
        bindings.routeAccess &&
        (await bindings.routeAccess(actor, op.method + ' ' + op.path)) !== true
      )
        continue;
      const scope = await bindings.policies[op.policy]!(call);
      if (
        !scope ||
        typeof scope !== 'object' ||
        (call.id && !(await withinRecordScope(call, scope)))
      )
        continue;
      const fields = Object.fromEntries(
        Object.entries(spec.fields).flatMap(([name, field]) => {
          const read = !scope.readable || scope.readable.includes(name);
          const write =
            (operation === 'create' || operation === 'update') &&
            field.writable &&
            (!scope.writable || scope.writable.includes(name)) &&
            !Object.hasOwn(scope.where ?? {}, name);
          return read || write
            ? [
                [
                  name,
                  { ...field, read, write, filter: read && field.filter, sort: read && field.sort },
                ] as const,
              ]
            : [];
        }),
      );
      operations[operation] = { fields };
    }
    if (Object.keys(operations).length) resources[resource] = { operations };
  }
  return { resources };
}
