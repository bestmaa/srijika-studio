import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error('Usage: pnpm release:version <semver>');
}

const root = resolve(import.meta.dirname, '..');
const previous = JSON.parse(
  await readFile(resolve(root, 'packages/cli/package.json'), 'utf8'),
).version;
const jsonFiles = [
  'packages/cli/package.json',
  'packages/mcp-server/package.json',
  'packages/create-srijika/package.json',
  'packages/native/package.json',
  'apps/vscode-srijika/package.json',
];

for (const relativePath of jsonFiles) {
  const absolutePath = resolve(root, relativePath);
  const value = JSON.parse(await readFile(absolutePath, 'utf8'));
  value.version = version;
  if (relativePath.endsWith('create-srijika/package.json')) {
    value.dependencies['@srijika/cli'] = version;
  }
  await writeFile(absolutePath, `${JSON.stringify(value, null, 2)}\n`);
}

const replacements = [
  {
    path: 'packages/native/src/cli.ts',
    pattern: /export const SRIJIKA_NATIVE_VERSION = '[^']+';/,
    replacement: `export const SRIJIKA_NATIVE_VERSION = '${version}';`,
  },
  {
    path: 'packages/cli/src/cli.ts',
    pattern: /export const SRIJIKA_CLI_VERSION = '[^']+';/,
    replacement: `export const SRIJIKA_CLI_VERSION = '${version}';`,
  },
  ...[
    'packages/project-scaffold/src/mcp.ts',
    'packages/project-scaffold/test/project-scaffold.test.ts',
    'docs/MONOREPO.md',
    'docs/STUDIO_PLUGIN_ARCHITECTURE.md',
    'plugins/srijika-studio/skills/srijika-studio/references/cli-and-runtime.md',
    'apps/portal/src/content/docs/docs/vscode.mdx',
    'apps/portal/src/content/docs/docs/cli-runtime.mdx',
  ].map((path) => ({
    path,
    pattern: /@srijika\/mcp-server@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g,
    replacement: `@srijika/mcp-server@${version}`,
  })),
  {
    path: 'packages/developer-engine/src/workspace.ts',
    pattern: /const SRIJIKA_PACKAGE_VERSION = '[^']+';/,
    replacement: `const SRIJIKA_PACKAGE_VERSION = '${version}';`,
  },
  {
    path: 'packages/create-srijika/test/create-srijika.test.mjs',
    pattern: /assert\.equal\(version\.stdout\.trim\(\), '[^']+'\);/,
    replacement: `assert.equal(version.stdout.trim(), '${version}');`,
  },
  ...[
    'apps/portal/src/pages/index.astro',
    'apps/portal/src/content/docs/docs/product-status.mdx',
    'apps/portal/src/content/docs/docs/cli-runtime.mdx',
    'apps/portal/src/content/docs/docs/react-native.mdx',
    'packages/native/README.md',
    'docs/VSCODE_RELEASE.md',
  ].map((path) => ({
    path,
    pattern: /v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g,
    replacement: `v${version}`,
  })),
  ...[
    'apps/portal/src/content/docs/docs/react-native.mdx',
    'packages/native/README.md',
    'docs/NPM_RELEASE.md',
  ].map((path) => ({
    path,
    pattern: /srijika-native-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.tgz/g,
    replacement: `srijika-native-${version}.tgz`,
  })),
  {
    path: 'apps/portal/src/pages/index.astro',
    pattern: /status: "\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)? beta"/,
    replacement: `status: "${version} beta"`,
  },
  {
    path: 'docs/NPM_RELEASE.md',
    pattern: /pnpm release:version \d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g,
    replacement: `pnpm release:version ${version}`,
  },
  {
    path: 'docs/NPM_RELEASE.md',
    pattern: /v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g,
    replacement: `v${version}`,
  },
  {
    path: 'docs/VSCODE_RELEASE.md',
    pattern: /pnpm release:version \d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g,
    replacement: `pnpm release:version ${version}`,
  },
  {
    path: 'docs/VSCODE_RELEASE.md',
    pattern: /srijika-language-support-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.vsix/g,
    replacement: `srijika-language-support-${version}.vsix`,
  },
  {
    path: 'docs/VSCODE_RELEASE.md',
    pattern: /srijika\.srijika-language-support@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g,
    replacement: `srijika.srijika-language-support@${version}`,
  },
];

for (const replacement of replacements) {
  const absolutePath = resolve(root, replacement.path);
  const source = await readFile(absolutePath, 'utf8');
  if (source.search(replacement.pattern) < 0) {
    throw new Error(`Version marker not found in ${replacement.path}`);
  }
  const updated = source.replace(replacement.pattern, replacement.replacement);
  await writeFile(absolutePath, updated);
}

// Keep installation instructions aligned across the portal and its mirrored references.
// Version tables and changelogs retain older entries for compatibility checks.
const guides = ['README.md', 'packages/cli/README.md'];
for (const directory of ['docs', 'apps/portal/src/content/docs/docs']) {
  for (const name of await readdir(resolve(root, directory))) {
    if (/\.mdx?$/.test(name)) guides.push(directory + '/' + name);
  }
}
if (previous !== version) {
  for (const guide of guides) {
    // Rehearsal measurements identify the exact archived build that produced them.
    if (guide === 'docs/PRODUCT-REHEARSAL.md') continue;
    const file = resolve(root, guide);
    const source = await readFile(file, 'utf8');
    const updated = source
      .split('\n')
      .map((line) => {
        const historical =
          /^\| (?:CLI|Editor and MCP) \d|^\*\*\d+\.\d+\.\d+\*\*$|^## What changed in |^Starting with |^In \d+\.\d+\.\d+\b/;
        if (
          historical.test(line) ||
          line.includes(`[${previous} roadmap]`) ||
          line.includes(`reported CLI ${previous}`)
        )
          return line;
        return line.replaceAll(previous, (value, offset) => {
          const prefix = line.slice(0, offset);
          if (prefix.endsWith('==') || /\d$/.test(prefix)) return value;
          return version;
        });
      })
      .join('\n');
    if (updated !== source) await writeFile(file, updated);
  }
}
console.log(`Srijika npm release version set to ${version}.`);
