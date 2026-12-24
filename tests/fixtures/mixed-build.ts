import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const changes = {
  ui: 'apps/web/src/features/home/Home.ui.tsx',
  server: 'apps/api/src/features/orders/pricing.ts',
  publicApi: 'apps/api/src/features/orders/orders.resource.ts',
  shared: 'packages/contract/index.ts',
  lock: 'package-lock.json',
  unknown: 'unmapped/new.txt',
};

export async function writeBuildFile(root: string, file: string, source: string) {
  const destination = join(root, file);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, source);
}

function json(value: unknown) {
  return JSON.stringify(value, null, 2) + '\n';
}

export async function writeBuildFixture(
  root: string,
  values: {
    title?: string;
    multiplier?: number;
    contract?: string;
    lock?: number;
    note?: string;
  } = {},
) {
  const title = values.title ?? 'Home';
  const version = values.contract ?? 'first';
  const operations = values.note ?? 'text';
  const files: Record<string, string> = {
    'srijika.workspace.json': json({
      version: 3,
      apps: [
        { id: 'api', root: 'apps/api', kind: 'api', mount: '/warehouse' },
        { id: 'web', root: 'apps/web', kind: 'react' },
        { id: 'contract', root: 'packages/contract', kind: 'package' },
      ],
    }),
    'package.json': json({ name: 'mixed-build-fixture', private: true, packageManager: 'npm' }),
    [changes.lock]: json({ lockfileVersion: 3, version: values.lock ?? 1 }),
    'apps/api/srijika.database.json': json({ version: 1, driver: 'sqlite' }),
    [changes.publicApi]:
      "export default { id: 'orders', fields: { id: { type: 'uuid', primary: true }, " +
      "note: { type: '" +
      operations +
      "' } }, operations: { list: { policy: 'reader' } } } as const;\n",
    [changes.server]:
      'export const scale = (value: number) => value * ' + (values.multiplier ?? 1) + ';\n',
    'apps/web/srijika.config.json': json({
      sourceOfTruth: 'tsx',
      entry: 'src/features/home/Home.ui.tsx',
    }),
    'apps/web/package.json': json({
      name: 'market-web',
      private: true,
      type: 'module',
      scripts: { typecheck: 'node --check build.mjs', build: 'node build.mjs' },
    }),
    [changes.ui]:
      'export interface HomeUIProps { title: string; }\n' +
      'export function HomeUI(props: HomeUIProps) {\n' +
      '  return <main title={props.title}>' +
      title +
      '</main>;\n' +
      '}\n',
    'apps/web/src/features/home/Home.connector.tsx':
      "import { HomeUI } from './Home.ui';\n" +
      'export function HomeConnector() { return <HomeUI title="Market" />; }\n',
    'apps/web/src/client.ts':
      "import { revision } from '@market/contract';\n" +
      "export const rows = () => fetch('/warehouse/api/orders');\n" +
      'export const version = revision;\n',
    'packages/contract/package.json': json({
      name: '@market/contract',
      private: true,
      type: 'module',
      exports: { '.': './index.ts' },
      scripts: { typecheck: 'node --check build.mjs', build: 'node build.mjs' },
    }),
    [changes.shared]: 'export const revision = ' + JSON.stringify(version) + ';\n',
  };
  const builder = (inputs: string[]) =>
    "import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';\n" +
    "mkdirSync('dist', { recursive: true });\n" +
    "writeFileSync('dist/artifact.txt', " +
    JSON.stringify(inputs) +
    ".map((file) => readFileSync(file, 'utf8')).join('\\n'));\n";
  files['apps/web/build.mjs'] = builder([
    'src/features/home/Home.ui.tsx',
    '../../packages/contract/index.ts',
    '../api/src/features/orders/orders.resource.ts',
  ]);
  files['packages/contract/build.mjs'] = builder(['index.ts']);
  for (const [file, source] of Object.entries(files)) await writeBuildFile(root, file, source);
}
