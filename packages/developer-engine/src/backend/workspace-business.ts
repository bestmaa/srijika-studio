export const directHost = `import { loadRuntimeBindings, startBackendAdapter, type AdapterContext } from '@srijika/cli/adapter';

export async function openService(root: string) {
  let current: AdapterContext | undefined;
  const handle = await startBackendAdapter(root, await loadRuntimeBindings(root), {
    version: 1,
    capabilities: ['sessions'],
    async start(context) { current = context; },
    async close() { current = undefined; },
  });
  return {
    close: () => handle.close(),
    async dispatch(request: Request) {
      if (!current) throw new Error('The service is closed.');
      return current.dispatch(request);
    },
  };
}
`;

const annotate = `import type { ActionContext } from '@srijika/cli/backend';

export async function annotate({db, row, input}: ActionContext) {
  const table = db.dialect === 'sqlite' ? 'srijika_data_orders' : 'srijika_data.orders';
  const {rows} = await db.query(
    'UPDATE ' + table + ' SET note=$1 WHERE id=$2 RETURNING *',
    [input['note'], row['id']],
  );
  if (!rows[0]) throw new Error('Order unavailable.');
  return rows[0];
}
`;

export function addBusinessAction(files: Record<string, string>) {
  const route = {
    access: 'managed',
    method: 'GET',
    path: '/api/tickets/:id',
    operation: 'orders.read',
  };
  files['apps/api/srijika.bindings.json'] =
    JSON.stringify({ version: 1, routes: [route] }, null, 2) + '\n';
  const root = 'src/features/orders/';
  const declaration = 'apps/api/' + root + 'orders.resource.ts';
  files[declaration] = files[declaration]!.replace(
    'operations:{',
    "operations:{annotate:{policy:'editor',input:{note:{type:'text',required:true}}},",
  );
  const path = root + 'operations/annotate/annotate.action.ts';
  files['apps/api/' + path] = annotate;
  files['apps/api/' + root + 'public.ts'] =
    "export { annotate } from './operations/annotate/annotate.action.ts';\n";
  const server = 'apps/api/srijika.server.ts';
  files[server] =
    "import { annotate } from './" +
    root +
    "public.ts';\n" +
    files[server]!.replace(
      'export default {',
      "export default {\n  actions: { 'orders.annotate': annotate },",
    );
}
