import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { initializeBackend } from '../../packages/developer-engine/src';
export async function createExplorerFixture(root: string, extra = 0) {
  const save = async (file: string, text: string) => {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  };
  const apps = [];
  for (const region of ['orders', 'archive']) {
    const path = 'services/' + region;
    await mkdir(join(root, path), { recursive: true });
    await initializeBackend(join(root, path), 'sqlite');
    await save(
      path + '/src/features/orders/orders.resource.ts',
      `export default {
    id:'orders',fields:{
      id:{type:'uuid',primary:true},note:{type:'text',writable:true},
      internal_code:{type:'text',private:true},status:{type:'text'}
    },operations:{list:{policy:'own'}}
  };`,
    );
    apps.push({
      id: region,
      root: path,
      kind: 'api',
      mount: '/' + region,
      databaseRef: 'inventory',
    });
  }
  await save(
    'lib/client/package.json',
    JSON.stringify({ name: '@store/orders', exports: { '.': './index.js' } }),
  );
  await save('lib/client/index.ts', "export {list} from './load.js';");
  await save('lib/client/load.ts', "export const list=()=>fetch('/orders/api/orders');");
  await save('apps/store/srijika.config.json', '{"sourceOfTruth":"tsx","entry":"src/Menu.ui.tsx"}');
  await save(
    'apps/store/src/Orders.ts',
    "import {list} from '@store/orders'; export const view=list;",
  );
  await save('apps/store/src/Orders.test.ts', "import './Orders.js';");
  await save('apps/store/src/Archive.test.ts', "fetch('/archive/api/orders');");
  await save('apps/store/src/Private.ts', 'export const internal=1;');
  await save(
    'apps/store/srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['src/Private.ts'] }),
  );
  for (let i = 0; i < extra; i++)
    await save(
      'apps/store/src/Item' + i + '.ts',
      "import {list} from '@store/orders'; export const load=list;",
    );
  apps.push(
    { id: 'client', root: 'lib/client', kind: 'package' },
    { id: 'store', root: 'apps/store', kind: 'react' },
  );
  await save('srijika.workspace.json', JSON.stringify({ version: 3, apps }));
}
