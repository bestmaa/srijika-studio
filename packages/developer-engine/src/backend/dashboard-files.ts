import ts from 'typescript';
import { adminTemplates } from './admin-templates.js';
import type { ServiceApp } from './workspace.js';

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const typePackages = {
  '@types/node': '22.19.21',
  '@types/react': '19.2.18',
  '@types/react-dom': '19.2.4',
  typescript: '6.0.3',
};

const config = json({
  compilerOptions: {
    target: 'ES2023',
    types: ['node', 'react', 'react-dom', 'next'],
    lib: ['dom', 'dom.iterable', 'esnext'],
    module: 'esnext',
    moduleResolution: 'bundler',
    jsx: 'react-jsx',
    strict: true,
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    allowJs: false,
    skipLibCheck: true,
    noEmit: true,
    isolatedModules: true,
    resolveJsonModule: true,
    esModuleInterop: true,
    incremental: true,
    tsBuildInfoFile: '.next/cache/tsconfig.tsbuildinfo',
    plugins: [{ name: 'next' }],
  },
  include: [
    'next-env.d.ts',
    '**/*.ts',
    '**/*.tsx',
    '.next/types/**/*.ts',
    '.next/dev/types/**/*.ts',
  ],
  exclude: ['node_modules'],
});
const adminConfig = String.raw`import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type App = { id: string; host: string; mount: string };
const path = resolve(process.cwd(), '../../srijika.workspace.json');
const workspace: { apps: App[] } = JSON.parse(readFileSync(path, 'utf8'));
const admin = workspace.apps.find(app => app.id === 'admin');
if (!admin) throw new Error('Missing admin mount.');
const mount = admin.mount;
if (!/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/.test(mount) ||
    workspace.apps.some(a => a.id !== admin.id && a.host === admin.host && a.mount === mount))
  throw new Error('Invalid or conflicting admin mount.');
const basePath = mount === '/' ? '' : mount;
export default { basePath, env: { NEXT_PUBLIC_ADMIN_BASE: basePath } };
`;

function seller(app: ServiceApp) {
  return {
    'next.config.ts':
      'export default { basePath: ' + JSON.stringify(app.mount === '/' ? '' : app.mount) + ' };\n',
    'app/layout.tsx': `export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
`,
    'app/page.tsx': `import { createClient } from '@workspace/api-client';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const client = createClient({
    baseUrl: process.env.API_ORIGIN ?? 'http://127.0.0.1:3000',
    headers: () => ({ Authorization: 'Bearer ' + (process.env.ORDERS_READ_TOKEN ?? '') }),
  });
  const { data } = await client.orders.list();
  return (
    <main>
      <h1>${app.id}</h1>
      <ul>
        {data.map(order => <li key={order.id}>{order.note ?? order.id}</li>)}
      </ul>
    </main>
  );
}
`,
  };
}

function javascript(templates: Record<string, string>) {
  const files: Record<string, string> = {};
  for (const [path, content] of Object.entries(templates)) {
    if (!/\.tsx?$/u.test(path)) {
      files[path] = content;
      continue;
    }
    if (path === 'lib/contracts.ts' || path === 'lib/team.ts') continue;
    const name =
      path === 'next.config.ts' ? 'next.config.mjs' : path.replace(/\.ts(x?)$/u, '.js$1');
    const result = ts.transpileModule(content, {
      fileName: path,
      compilerOptions: {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.Preserve,
      },
    });
    files[name] = result.outputText;
  }
  return files;
}

export function dashboardFiles(
  app: ServiceApp,
  dependencies: Record<string, string>,
  builtin = false,
  strict = false,
): Record<string, string> {
  const templates =
    app.kind === 'admin'
      ? {
          ...adminTemplates,
          'lib/mode.ts': 'export const builtin = ' + String(builtin) + ';\n',
          'next.config.ts': adminConfig,
        }
      : seller(app);
  return {
    'package.json': json({
      name: app.id,
      private: true,
      type: 'module',
      scripts: {
        dev: 'next dev',
        build: 'next build',
        start: 'next start',
        ...(strict && { typecheck: 'tsc --noEmit' }),
      },
      dependencies,
      ...(strict && { devDependencies: typePackages }),
    }),
    ...(strict ? { ...templates, 'tsconfig.json': config } : javascript(templates)),
  };
}
