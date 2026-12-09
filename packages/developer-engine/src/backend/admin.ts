import type { BackendModel } from './model.js';
import type { Call, RuntimeBindings, Scope } from './operation-types.js';
import { publicContract } from './public-contract.js';

export async function adminCapabilities(
  model: BackendModel,
  bindings: RuntimeBindings,
  actor: unknown,
  withinRecordScope: (call: Call, scope: Scope) => Promise<boolean>,
  resourceId?: string,
  id?: string,
) {
  const contract = publicContract(model);
  const resources: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [resource, spec] of Object.entries(contract.resources)) {
    if (resourceId && resource !== resourceId) continue;
    const operations: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [operation, op] of Object.entries(spec.operations)) {
      const call: Call = {
        resource,
        operation,
        actor,
        ...(id && op.path.includes('/:id') && { id }),
      };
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
                ],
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
