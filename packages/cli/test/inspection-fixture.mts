import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const field = 'menu/field/price_minor';
export const folder = 'src/features/menu';
export const pricing = folder + '/pricing.ts';
export const testFile = 'test/menu.test.mts';
export const editPrice = (root: string, factor: number) =>
  writeFile(
    join(root, pricing),
    "import type { Row } from './rows.ts';\nexport const total = (row: Row) => row.price_minor * " +
      factor +
      ';\n',
  );

export async function writeMenu(root: string) {
  const save = (path: string, source: string) => writeFile(join(root, path), source);
  await mkdir(join(root, folder), { recursive: true });
  await mkdir(join(root, 'test'), { recursive: true });
  await save(
    folder + '/menu.resource.ts',
    "export default { id:'menu',fields:{id:{type:'uuid',primary:true},price_minor:{type:'integer',required:true,writable:true}},operations:{list:{policy:'reader'},create:{policy:'editor'}}} as const;\n",
  );
  await save(
    folder + '/rows.ts',
    "import type declaration from './menu.resource.ts';\nexport type Row = {id:string;price_minor:number};\nexport type Menu = typeof declaration;\n",
  );
  for (let index = 0; index < 80; index++)
    await save(
      folder + '/card' + index + '.ts',
      "import type { Row } from './rows.ts';\nexport const label=(row:Row)=>row.id;\n",
    );
  await editPrice(root, 1);
  await save(
    testFile,
    "import test from 'node:test'; import assert from 'node:assert/strict'; import { total } from '../" +
      pricing +
      "';\ntest('empty price',()=>assert.equal(total({id:'1',price_minor:0}),0));\ntest('nonzero price',()=>assert.ok(total({id:'2',price_minor:125})>=125));\n",
  );
  await save(
    'test/orders.test.mts',
    "import test from 'node:test'; import assert from 'node:assert/strict'; test('empty order',()=>assert.equal([].length,0));\n",
  );
}
