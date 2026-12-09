import type {
  SrijikaArchitectureCapability,
  SrijikaTestContract,
  SrijikaTestOwner,
} from '@srijika/architecture-rules';

import type {
  SrijikaGeneratedTestArtifact,
  SrijikaGeneratedTestFile,
  SrijikaTestEvidenceFiles,
  SrijikaTestPackageRequirement,
} from './testing.js';
import { SRIJIKA_GENERATED_TEST_HEADER } from './testing.js';
import { nextOwnerSignatures } from './next-owner-signatures.js';

export const SRIJIKA_NEXT_TEST_ADAPTER_VERSION = 'srijika-next-tests-v1' as const;

export interface SrijikaNextTestAdapterPlan {
  version: typeof SRIJIKA_NEXT_TEST_ADAPTER_VERSION;
  framework: 'next-app-router';
  contractVersion: SrijikaTestContract['version'];
  files: readonly SrijikaGeneratedTestFile[];
  artifacts: readonly SrijikaGeneratedTestArtifact[];
  uncoveredRequirementIds: readonly string[];
  scripts: Readonly<Record<string, string>>;
  devDependencies: readonly SrijikaTestPackageRequirement[];
  evidence: SrijikaTestEvidenceFiles;
}

export interface BuildSrijikaNextTestAdapterOptions {
  packageManager?: 'pnpm' | 'npm' | 'yarn' | 'bun';
  port?: number;
  projectConfig?: 'tsconfig.json' | 'jsconfig.json';
  sources?: Readonly<Record<string, string>>;
  aliases?: Readonly<Record<string, string>>;
}

function ownerSlug(ownerId: string): string {
  return ownerId
    .replace(/[:/]+/gu, '--')
    .replace(/[^A-Za-z0-9-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .toLowerCase();
}

function stripSourceExtension(value: string): string {
  return value.replace(/\.(?:[cm]?[jt]sx?)$/iu, '');
}

function relativeModuleSpecifier(fromFile: string, toFile: string): string {
  const from = fromFile.replaceAll('\\', '/').split('/');
  const to = stripSourceExtension(toFile.replaceAll('\\', '/')).split('/');
  from.pop();
  let shared = 0;
  while (shared < from.length && shared < to.length && from[shared] === to[shared]) shared += 1;
  const joined = [
    ...Array.from({ length: from.length - shared }, () => '..'),
    ...to.slice(shared),
  ].join('/');
  return joined.startsWith('.') ? joined : `./${joined}`;
}

function visualEntry(owner: SrijikaTestOwner) {
  return (
    owner.files.find(({ role }) => role === 'connector') ??
    owner.files.find(({ role }) => role === 'ui')
  );
}

function visualSymbol(owner: SrijikaTestOwner): string {
  return `${owner.name}${owner.capabilities.includes('connector') ? 'Connector' : 'UI'}`;
}

interface PreviewOwner {
  owner: SrijikaTestOwner;
  client: boolean;
  fixtureRequired: boolean | null;
}

const testRoot = 'tests/srijika-next';
const playwrightVersion = '1.62.1';
function fixtureTypes(owners: readonly SrijikaTestOwner[]): string {
  const members = owners.map((owner) => {
    const file = visualEntry(owner)!.fileName;
    const path = relativeModuleSpecifier(testRoot + '/owner-fixture-types.generated.ts', file);
    return `  '${owner.id}'?: ComponentProps<typeof import('${path}').${visualSymbol(owner)}> & object;`;
  });
  return `${SRIJIKA_GENERATED_TEST_HEADER}
${owners.length ? "import type { ComponentProps } from 'react';" : ''}
export type OwnerFixtures = Readonly<{
${members.join('\n')}
}>;
`;
}

function previewRegistry(owners: readonly PreviewOwner[], file: string) {
  const imports = owners.map(({ owner }, index) => {
    const path = relativeModuleSpecifier(file, visualEntry(owner)!.fileName);
    return `import { ${visualSymbol(owner)} as Owner${index} } from '${path}';`;
  });
  const entries = owners.map(
    ({ owner, fixtureRequired }, index) =>
      `  '${owner.id}': (props) => renderOwner('${owner.id}', Owner${index} as unknown as PreviewComponent, ${fixtureRequired}, props),`,
  );
  return `import type { ReactNode } from 'react';
${owners.length ? "import { renderOwner, type PreviewComponent } from './owner-preview';" : ''}
${imports.join('\n')}

const owners: Readonly<Record<string, (props: object | undefined) => ReactNode>> = {
${entries.join('\n')}
};
`;
}

function nextHarnessPage(owners: readonly PreviewOwner[]): string {
  const path = testRoot + '/harness/app/page.tsx';
  return `${SRIJIKA_GENERATED_TEST_HEADER}
import ClientOwners from './client-owners';
import { ownerFixtures } from '../../owner-fixtures';
import { fixtureFor } from './owner-preview';
const clientIds = new Set<string>(${JSON.stringify(owners.filter((item) => item.client).map((item) => item.owner.id))});
${previewRegistry(
  owners.filter((item) => !item.client),
  path,
)}
export const dynamic = 'force-dynamic';

export default async function SrijikaOwnerHarnessPage({
  searchParams,
}: {
  searchParams: Promise<{ owner?: string }>;
}) {
  const ownerId = (await searchParams).owner ?? '';
  if (Object.prototype.hasOwnProperty.call(owners, ownerId)) return owners[ownerId]!(fixtureFor(ownerFixtures, ownerId));
  if (clientIds.has(ownerId)) return <ClientOwners ownerId={ownerId} fallback={fixtureFor(ownerFixtures, ownerId)} />;
  return <main>Unknown Srijika owner</main>;
}
`;
}

function clientOwners(owners: readonly PreviewOwner[]): string {
  const path = testRoot + '/harness/app/client-owners.tsx';
  return `${SRIJIKA_GENERATED_TEST_HEADER}
'use client';
import { clientFixtures } from '../../owner-client-fixtures';
import { fixtureFor } from './owner-preview';
${previewRegistry(
  owners.filter((item) => item.client),
  path,
)}
export default function ClientOwners({ ownerId, fallback }: { ownerId: string; fallback: object | undefined }) {
  if (Object.prototype.hasOwnProperty.call(owners, ownerId)) {
    return owners[ownerId]!(fixtureFor(clientFixtures, ownerId) ?? fallback);
  }
  return <main>Unknown Srijika owner</main>;
}
`;
}

const ownerPreview = `${SRIJIKA_GENERATED_TEST_HEADER}
import type { ComponentType } from 'react';
export type PreviewComponent = ComponentType<Record<string, unknown>>;
export function fixtureFor(fixtures: Readonly<Partial<Record<string, object>>>, id: string) {
  return Object.prototype.hasOwnProperty.call(fixtures, id) ? fixtures[id] : undefined;
}

export function renderOwner(id: string, Owner: PreviewComponent, required: boolean | null, props: object | undefined) {
  if (!props && (required ?? (Owner.length > 0))) {
    return <main data-srijika-test-owner={id} data-srijika-missing-fixture>
      Add fixture props for {id} in tests/srijika-next/owner-fixtures.ts or owner-client-fixtures.ts.
    </main>;
  }
  return <main data-srijika-test-owner={id}><Owner {...(props ?? {})} /></main>;
}
`;

function browserTest(owner: SrijikaTestOwner, slug: string): string {
  return `${SRIJIKA_GENERATED_TEST_HEADER}
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const ownerUrl = '/?owner=${encodeURIComponent(owner.id)}';
async function openOwner(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(ownerUrl);
  const boundary = page.locator('[data-srijika-test-owner="${owner.id}"]').first();
  await expect(boundary).toBeVisible();
  test.skip(await boundary.getAttribute('data-srijika-missing-fixture') !== null,
    'Add fixture props for ${owner.id} in tests/srijika-next/owner-fixtures.ts or owner-client-fixtures.ts.');
  expect(errors).toEqual([]);
  return boundary;
}

test.describe('${owner.id} in the real Next App Router', () => {
  test('renders its Server/Client Component boundary', async ({ page }) => { await openOwner(page); });
  test('@visual keeps its fixed-viewport boundary stable', async ({ page }) => {
    await expect(await openOwner(page)).toHaveScreenshot('${slug}.png');
  });
  test('@a11y has no automatically detectable WCAG A/AA violations', async ({ page }) => {
    await openOwner(page);
    const result = await new AxeBuilder({ page })
      .include('[data-srijika-test-owner="${owner.id}"]')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(result.violations).toEqual([]);
  });
});
`;
}

function runtimeTest(
  owner: SrijikaTestOwner,
  runtimeFiles: readonly { fileName: string; role: SrijikaArchitectureCapability }[],
  relativePath: string,
): string {
  const imports = runtimeFiles
    .map(
      (file, index) =>
        `import * as runtime${index} from '${relativeModuleSpecifier(relativePath, file.fileName)}';`,
    )
    .join('\n');
  const assertions = runtimeFiles
    .map(
      (file, index) =>
        `    expect(Object.keys(runtime${index}).length, '${file.role}:${file.fileName}').toBeGreaterThan(0);`,
    )
    .join('\n');
  return `${SRIJIKA_GENERATED_TEST_HEADER}
import { describe, expect, it } from 'vitest';
${imports}
describe('${owner.id}', () => {
  it('loads every framework-neutral runtime module', () => {
${assertions}
  });
});
`;
}

export function buildSrijikaNextTestAdapterPlan(
  contract: SrijikaTestContract,
  options: BuildSrijikaNextTestAdapterOptions = {},
): SrijikaNextTestAdapterPlan {
  const packageManager = options.packageManager ?? 'pnpm';
  const execNext = {
    npm: 'npm exec -- next',
    pnpm: 'pnpm exec next',
    yarn: 'yarn run next',
    bun: 'bun x next',
  }[packageManager];
  const port = options.port ?? 4175;
  if (!Number.isSafeInteger(port) || port < 1_024 || port > 65_535) {
    throw new Error('The Srijika Next test port must be an integer from 1024 through 65535.');
  }
  const visualOwners = contract.owners.filter((owner) => owner.capabilities.includes('ui'));
  const signature =
    options.sources &&
    nextOwnerSignatures(
      visualOwners.map((owner) => visualEntry(owner)!.fileName),
      options.sources,
      options.aliases ?? {},
    );
  const previews = visualOwners.map((owner) => ({
    owner,
    ...(signature
      ? signature(visualEntry(owner)!.fileName, visualSymbol(owner))
      : { client: false, fixtureRequired: null }),
  }));
  const files: SrijikaGeneratedTestFile[] = [
    {
      relativePath: 'tests/srijika-next/contract.generated.json',
      source: `${JSON.stringify(contract, null, 2)}\n`,
      mode: 'generated',
    },
    {
      relativePath: 'tests/srijika-next/owner-fixtures.ts',
      source:
        "import type { OwnerFixtures } from './owner-fixture-types.generated';\nexport const ownerFixtures: OwnerFixtures = {};\n",
      mode: 'create-only',
    },
    {
      relativePath: 'tests/srijika-next/owner-client-fixtures.ts',
      source:
        "import type { OwnerFixtures } from './owner-fixture-types.generated';\nexport const clientFixtures: OwnerFixtures = {};\n",
      mode: 'create-only',
    },
    {
      relativePath: 'tests/srijika-next/owner-fixture-types.generated.ts',
      source: fixtureTypes(visualOwners),
      mode: 'generated',
    },
    {
      relativePath: 'tests/srijika-next/harness/app/owner-preview.tsx',
      source: ownerPreview,
      mode: 'generated',
    },
    {
      relativePath: 'tests/srijika-next/harness/app/client-owners.tsx',
      source: clientOwners(previews),
      mode: 'generated',
    },
    {
      relativePath: 'tests/srijika-next/harness/app/layout.tsx',
      source: `${SRIJIKA_GENERATED_TEST_HEADER}\nimport type { ReactNode } from 'react';\nexport default function Layout({ children }: { children: ReactNode }) { return <html lang="en"><body>{children}</body></html>; }\n`,
      mode: 'generated',
    },
    {
      relativePath: 'tests/srijika-next/harness/app/page.tsx',
      source: nextHarnessPage(previews),
      mode: 'generated',
    },
    {
      relativePath: 'tests/srijika-next/harness/next.config.mjs',
      source: `${SRIJIKA_GENERATED_TEST_HEADER}\nimport path from 'node:path';\nimport { fileURLToPath } from 'node:url';\nconst directory = path.dirname(fileURLToPath(import.meta.url));\nexport default { ${options.projectConfig ? "typescript: { tsconfigPath: 'tsconfig.srijika.json' }, " : ''}turbopack: { root: path.resolve(directory, '../../..') } };\n`,
      mode: 'generated',
    },
    {
      relativePath: 'tests/srijika-next/vitest.config.ts',
      source: `${SRIJIKA_GENERATED_TEST_HEADER}\nimport { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { environment: 'node', include: ['tests/srijika-next/owners/*.unit.test.ts'], reporters: ['default', 'json'], outputFile: { json: 'test-results/srijika-next/vitest.json' } } });\n`,
      mode: 'generated',
    },
    {
      relativePath: 'tests/srijika-next/playwright.config.ts',
      source: `${SRIJIKA_GENERATED_TEST_HEADER}\nimport { defineConfig, devices } from '@playwright/test';\nconst port = Number(process.env['SRIJIKA_NEXT_TEST_PORT'] ?? ${port});\nconst projectRoot = process.cwd();\nexport default defineConfig({ testDir: './owners', testMatch: '**/*.spec.ts', outputDir: '../../test-results/srijika-next/browser-artifacts', reporter: [['list'], ['json', { outputFile: '../../test-results/srijika-next/playwright.json' }]], fullyParallel: true, use: { baseURL: \`http://127.0.0.1:\${port}\`, trace: 'retain-on-failure', screenshot: 'only-on-failure' }, projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }], webServer: { cwd: projectRoot, command: '${execNext} dev tests/srijika-next/harness --hostname 127.0.0.1 --port ' + port, url: \`http://127.0.0.1:\${port}\`, reuseExistingServer: !process.env['CI'], timeout: 120_000 } });\n`,
      mode: 'generated',
    },
  ];
  if (options.projectConfig) {
    const config = {
      extends: '../../../' + options.projectConfig,
      compilerOptions: {
        noEmit: true,
        jsx: 'react-jsx',
        incremental: true,
        plugins: [{ name: 'next' }],
      },
      include: ['next-env.d.ts', '.next/types/**/*.ts', '.next/dev/types/**/*.ts', 'app/**/*.tsx'],
      exclude: ['node_modules'],
    };
    files.push({
      relativePath: 'tests/srijika-next/harness/tsconfig.srijika.json',
      source: SRIJIKA_GENERATED_TEST_HEADER + '\n' + JSON.stringify(config, null, 2) + '\n',
      mode: 'generated',
    });
  }
  files.push({
    relativePath: 'tests/srijika-next/owners/contract.unit.test.ts',
    source: `${SRIJIKA_GENERATED_TEST_HEADER}
import { readFileSync, statSync } from 'node:fs';
import { expect, it } from 'vitest';

interface Owner { id: string; files: { fileName: string }[] }
const { owners } = JSON.parse(readFileSync(new URL('../contract.generated.json', import.meta.url), 'utf8')) as { owners: Owner[] };

it('maps each owner to its project source files', () => {
  expect(owners.map(({ id }) => id)).toEqual(${JSON.stringify(contract.owners.map(({ id }) => id))});
  expect(new Set(owners.map(({ id }) => id)).size).toBe(owners.length);
  for (const owner of owners) {
    expect(owner.files.length, owner.id).toBeGreaterThan(0);
    for (const { fileName } of owner.files) expect(statSync(fileName).isFile(), fileName).toBe(true);
  }
});
`,
    mode: 'generated',
  });
  const artifacts: SrijikaGeneratedTestArtifact[] = [];
  for (const owner of contract.owners) {
    const slug = ownerSlug(owner.id);
    if (owner.capabilities.includes('ui')) {
      const path = `tests/srijika-next/owners/${slug}.spec.ts`;
      files.push({ relativePath: path, source: browserTest(owner, slug), mode: 'generated' });
      artifacts.push({
        ownerId: owner.id,
        relativePath: path,
        requirementIds: owner.requirements
          .filter(
            ({ layer }) =>
              layer === 'component' ||
              layer === 'browser' ||
              layer === 'visual' ||
              layer === 'accessibility',
          )
          .map(({ id }) => id),
      });
    }
    const runtimeFiles = owner.files.flatMap((file) =>
      file.role === 'store' || file.role === 'logic' || file.role === 'api'
        ? [{ fileName: file.fileName, role: file.role }]
        : [],
    );
    if (runtimeFiles.length > 0) {
      const path = `tests/srijika-next/owners/${slug}.unit.test.ts`;
      files.push({
        relativePath: path,
        source: runtimeTest(owner, runtimeFiles, path),
        mode: 'generated',
      });
      artifacts.push({
        ownerId: owner.id,
        relativePath: path,
        requirementIds: owner.requirements
          .filter(({ layer }) => layer === 'unit')
          .map(({ id }) => id),
      });
    }
  }
  const covered = new Set([
    ...contract.owners.flatMap((owner) =>
      owner.requirements
        .filter(({ layer }) => layer === 'architecture' || layer === 'typecheck')
        .map(({ id }) => id),
    ),
    ...artifacts.flatMap(({ requirementIds }) => requirementIds),
  ]);
  return {
    version: SRIJIKA_NEXT_TEST_ADAPTER_VERSION,
    framework: 'next-app-router',
    contractVersion: contract.version,
    files: files.sort((left, right) => left.relativePath.localeCompare(right.relativePath)),
    artifacts: artifacts.sort(
      (left, right) =>
        left.ownerId.localeCompare(right.ownerId) ||
        left.relativePath.localeCompare(right.relativePath),
    ),
    uncoveredRequirementIds: contract.owners
      .flatMap((owner) => owner.requirements.map(({ id }) => id))
      .filter((id) => !covered.has(id))
      .sort(),
    scripts: {
      'test:srijika:next': `${packageManager} run test:srijika:next:unit && ${packageManager} run test:srijika:next:browser`,
      'test:srijika:next:unit': 'vitest run --config tests/srijika-next/vitest.config.ts',
      'test:srijika:next:browser':
        'playwright test --config tests/srijika-next/playwright.config.ts',
    },
    devDependencies: [
      { name: '@axe-core/playwright', version: '4.12.1', reason: 'Owner WCAG evidence.' },
      { name: '@playwright/test', version: playwrightVersion, reason: 'Real App Router evidence.' },
      {
        name: 'playwright-core',
        version: playwrightVersion,
        reason: 'Match the Axe and Playwright page types.',
      },
      { name: 'vitest', version: '4.1.12', reason: 'Framework-neutral runtime unit tests.' },
    ],
    evidence: {
      vitestJson: 'test-results/srijika-next/vitest.json',
      playwrightJson: 'test-results/srijika-next/playwright.json',
    },
  };
}
