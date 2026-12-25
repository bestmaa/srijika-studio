import type { BackendOperation, FieldType } from './model.js';
import type { PublicContract, PublicResource } from './public-contract.js';

export type InputField = { type: FieldType; required: boolean; nullable: boolean };

export function sdkInput(
  resource: PublicResource,
  name: string,
  op: BackendOperation,
): [string, InputField][] | undefined {
  if (name === 'create' || name === 'update') {
    return Object.entries(resource.fields)
      .filter(([, field]) => field.writable)
      .map(([key, field]) => [
        key,
        {
          type: field.type,
          required: name === 'create' && !field.nullable,
          nullable: field.nullable,
        },
      ]);
  }
  return (
    op.input &&
    Object.entries(op.input).map(([key, field]) => [
      key,
      { type: field.type, required: !!field.required, nullable: !field.required },
    ])
  );
}

export function pascal(name: string) {
  return name
    .split(/[-_]/u)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

// Refuse ambiguous names instead of silently changing a published API when a
// second resource with the same target-language spelling is introduced.
export function distinctSymbols() {
  const seen = new Set<string>();
  return (value: string) => {
    if (seen.has(value))
      throw new Error(
        'Conflicting generated SDK identifier ' +
          value +
          '. Rename one of the source declarations.',
      );
    seen.add(value);
    return value;
  };
}

export function sdkResources(contract: PublicContract) {
  const valid = /^[a-z][a-z0-9_]{0,62}$/u;
  const names = distinctSymbols();
  return Object.entries(contract.resources).map(([id, resource]) => {
    if (!valid.test(id)) throw new Error('Invalid SDK resource name.');
    const tag = names(pascal(id));
    for (const key of Object.keys(resource.fields))
      if (!valid.test(key)) throw new Error('Invalid SDK field name.');
    for (const [name, operation] of Object.entries(resource.operations)) {
      if (
        !/^[a-z][a-z0-9-]*$/u.test(name) ||
        !['GET', 'POST', 'PATCH', 'DELETE'].includes(operation.method)
      )
        throw new Error('Invalid SDK operation.');
      if (
        !/^\/(?:[a-zA-Z0-9_-]+|:id)(?:\/(?:[a-zA-Z0-9_-]+|:id))*\/?$/u.test(operation.path) ||
        operation.path.split('/:id').length > 2
      )
        throw new Error('Invalid SDK operation path.');
      if (Object.keys(operation.input ?? {}).some((key) => !valid.test(key)))
        throw new Error('Invalid SDK action input name.');
    }
    return { id, tag, resource };
  });
}
