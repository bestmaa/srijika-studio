import { managedServer, accessSource, installationSource } from './admin-access.js';
import { SRIJIKA_PACKAGE_VERSION } from '../workspace.js';
import type { WorkspaceChoice } from './workspace-choice.js';
import { planBackendGeneration, applyBackendGeneration } from './generation.js';
import { pythonGenerator } from './python-generator.js';
import { goPostgresGenerator } from './go-postgres-generator.js';
import { rustPostgresGenerator } from './rust-postgres-generator.js';
import { catalog } from './modules/catalog.js';
import { orderModules, resource, text, relation } from './modules/definition.js';
import { addBusinessAction, directHost } from './workspace-business.js';
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

function typescriptFiles(choice: WorkspaceChoice): Record<string, string> {
  const builtin = choice.auth === 'builtin';
  return {
    'apps/api/package.json': json({
      name: 'api',
      private: true,
      type: 'module',
      scripts: {
        ...(choice.adapter === 'starter'
          ? { dev: 'srijika backend serve .' }
          : choice.adapter === 'custom'
            ? { dev: 'node --experimental-strip-types src/host/server.ts .' }
            : {}),
        build: 'srijika backend check . && tsc --noEmit',
      },
      devDependencies: {
        '@srijika/cli': SRIJIKA_PACKAGE_VERSION,
        '@types/node': '22.19.21',
        typescript: '6.0.3',
      },
    }),
    'apps/api/tsconfig.json': json({
      compilerOptions: {
        target: 'ES2023',
        module: 'NodeNext',
        types: ['node'],
        strict: true,
        exactOptionalPropertyTypes: true,
        noUncheckedIndexedAccess: true,
        erasableSyntaxOnly: true,
        allowImportingTsExtensions: true,
        noEmit: true,
        verbatimModuleSyntax: true,
      },
      include: ['srijika.server.ts', 'src', ...(choice.adapter === 'none' ? ['direct.ts'] : [])],
    }),
    'apps/api/src/features/orders/orders.resource.ts':
      "export default {\n  id: 'orders',\n  fields: {id:{type:'uuid',primary:true},note:{type:'text',writable:true,filter:true,sort:true}},\n  operations:{list:{policy:'reader'},read:{policy:'reader'},create:{policy:'editor'},update:{policy:'editor'}},\n} as const;\n",
    ...(builtin && {
      'apps/api/src/shared/access.ts': accessSource,
      'apps/api/src/shared/installation.ts': installationSource,
    }),
    'apps/api/srijika.server.ts': builtin
      ? managedServer
      : `import { timingSafeEqual } from 'node:crypto';
import type { RuntimeBindings } from '@srijika/cli/backend';

function matches(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default {
  authenticate(req) {
    const token = req.headers.get('authorization') ?? '';
    if (process.env.ORDERS_EDIT_TOKEN && matches(token, 'Bearer ' + process.env.ORDERS_EDIT_TOKEN)) return 'editor';
    if (process.env.ORDERS_READ_TOKEN && matches(token, 'Bearer ' + process.env.ORDERS_READ_TOKEN)) return 'reader';
    return null;
  },
  ...(process.env.SRIJIKA_ADMIN_ENABLED === 'true' && {
    admin: {
      allow: (actor: unknown) => actor === 'editor' || actor === 'reader',
      graphApps: (actor: unknown) => actor === 'editor' ? ['admin', 'seller', 'storefront'] as const : false as const,
    },
  }),
  policies: {
    reader: ({ actor }) => actor ? {} : false,
    editor: ({ actor }) => actor === 'editor' ? {} : false,
  },
} satisfies RuntimeBindings;
`,
  };
}

export function starterFiles(choice: WorkspaceChoice, assets: Record<string, string>) {
  const files = { ...assets };
  if (choice.target !== 'typescript' || choice.mode === 'architecture-only') {
    files['apps/api/package.json'] = json({
      name: 'api',
      private: true,
      type: 'module',
      ...(choice.mode === 'architecture-only' &&
        choice.target === 'typescript' && {
          devDependencies: { typescript: '6.0.3' },
          scripts: { build: 'tsc --noEmit' },
        }),
    });
    if (choice.mode === 'architecture-only' && choice.target === 'typescript') {
      files['apps/api/tsconfig.json'] = json({
        compilerOptions: {
          module: 'NodeNext',
          target: 'ES2023',
          strict: true,
          noEmit: true,
          noUncheckedIndexedAccess: true,
          exactOptionalPropertyTypes: true,
        },
        include: ['src', '*.ts'],
      });
      files['apps/api/src/features/orders/public.ts'] =
        'export function total(amounts: readonly number[]) {\n  return amounts.reduce((sum, item) => sum + item, 0);\n}\n';
    }
    return files;
  }
  Object.assign(files, typescriptFiles(choice));
  if (choice.mode === 'hybrid') addBusinessAction(files);
  if (choice.adapter === 'none') files['apps/api/direct.ts'] = directHost;
  return files;
}

export function identityTables() {
  const tables: Record<string, string> = {};
  for (const { resources } of orderModules(['audit'], catalog))
    for (const [id, fields] of Object.entries(resources))
      tables['src/features/' + id + '/' + id + '.resource.ts'] = resource(id, fields);
  tables['src/features/recoverykeys/recoverykeys.resource.ts'] = resource('recoverykeys', {
    account: { ...relation('accounts'), unique: true },
    digest: text,
  });
  return tables;
}

export async function generateNative(api: string, target: WorkspaceChoice['target']) {
  const generator =
    target === 'python'
      ? pythonGenerator
      : target === 'go'
        ? goPostgresGenerator
        : rustPostgresGenerator;
  const plan = await planBackendGeneration(api, generator, target);
  await applyBackendGeneration(api, plan.planId, generator, target);
}
