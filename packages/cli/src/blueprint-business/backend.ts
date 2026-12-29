import type { BusinessFlow } from './flows.js';

export function resourceSource(flow: BusinessFlow) {
  return `export default {
  id: '${flow.resource}',
  fields: {
    id: { type: 'uuid', primary: true },
    title: { type: 'text', required: true, writable: true },
    ${flow.detail}: { type: 'text', required: true, writable: true },
${flow.resource === 'orders' ? "    note: { type: 'text', writable: true },\n" : ''}    status: { type: 'text' },
  },
  operations: {
    list: { policy: 'reader' },
    read: { policy: 'reader' },
    create: { policy: 'editor' },
    ${flow.action}: { policy: 'editor', input: {} },
  },
} as const;
`;
}

export function actionSource(flow: BusinessFlow) {
  return `import type { ActionContext } from '@srijika/cli/backend';

export async function advance({ db, row }: ActionContext) {
  const table = db.dialect === 'sqlite' ? 'srijika_data_${flow.resource}' : 'srijika_data.${flow.resource}';
  const { rows } = await db.query(
    'UPDATE ' + table + ' SET status = $1 WHERE id = $2 RETURNING *',
    ['${flow.state}', row['id']],
  );
  if (!rows[0]) throw new Error('The ${flow.record} is unavailable.');
  return rows[0];
}
`;
}

export function withBusinessActions(base: string, flows: readonly BusinessFlow[]) {
  const marker = 'export default {';
  if (base.split(marker).length !== 2 || /\bactions\s*:/u.test(base))
    throw new Error('The staged service must use the unmodified managed starter bindings.');
  const imports = flows.map(
    ({ resource }, index) =>
      `import { advance as advance${index} } from './src/features/${resource}/public.ts';`,
  );
  const actions = flows.map(
    ({ resource, action }, index) => `    '${resource}.${action}': advance${index},`,
  );
  return (
    imports.join('\n') +
    '\n' +
    base.replace(marker, `${marker}\n  actions: {\n${actions.join('\n')}\n  },`)
  );
}
