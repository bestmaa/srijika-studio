import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const resourceCount = 64;

export async function writeCatalog(root: string, broken: boolean) {
  for (let index = 0; index < resourceCount; index++) {
    const id = 'item' + index;
    const dir = join(root, 'src/features', id);
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, id + '.resource.ts'),
      `export default {
  id: '${id}',
  fields: { id: { type: 'uuid', primary: true }, note: { type: '${broken ? 'invalid' : 'text'}' } },
  operations: { list: { policy: 'reader' } }
} as const;
`,
    );
  }
}
