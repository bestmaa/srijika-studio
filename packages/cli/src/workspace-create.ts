import { projectMcpArguments, projectMcpProfile } from '@srijika/project-scaffold';
import { createInterface } from 'node:readline';
import { stdin, stderr } from 'node:process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readFile, lstat, mkdtemp, rm } from 'node:fs/promises';
import { createConfiguredWorkspace, planBackendMigration } from '@srijika/developer-engine';
import { workspaceAssets } from '../scripts/workspace-assets.mjs';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import {
  workspaceChoice,
  workspaceProfiles,
  choiceFile,
  type WorkspaceChoice,
} from './workspace-choice.js';
import { pythonGuide, pythonStarter } from './starters/python.js';
import { goStarter } from './starters/go.js';
import { rustStarter } from './starters/rust.js';

declare const __SRIJIKA_PACKAGED__: boolean;
const names = ['target', 'mode', 'adapter', 'database', 'apps', 'auth'];

function apps(input: string | undefined) {
  return input === undefined || input === 'none' ? [] : input.split(',').map((name) => name.trim());
}

export function workspaceOptions(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['json']);
  if (parsed.positionals.length !== 2) throw new Error('Use backend workspace options [--json].');
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(workspaceProfiles, null, 2));
  else {
    console.log('Target | Mode | Adapter | Host | Database | Auth | Frontends');
    for (const p of workspaceProfiles)
      console.log(
        [
          p.target,
          p.mode,
          p.adapter,
          p.host,
          p.database.join('/'),
          p.auth.join('/'),
          p.admin ? 'admin and dashboards' : p.apps ? 'dashboards' : 'none',
        ].join(' | '),
      );
    console.log(
      'Python can use built-in identity without admin. Native admin requires built-in identity. Architecture-only leaves hosting and data to the project.',
    );
  }
  return 0;
}

async function promptWorkspace() {
  const reader = createInterface({ input: stdin, crlfDelay: Infinity });
  const lines = reader[Symbol.asyncIterator]();
  async function ask(label: string, values: readonly string[], fallback: string) {
    stderr.write(label + ' [' + values.join('/') + '] (' + fallback + ') ');
    const answer = await lines.next();
    if (answer.done) throw new Error('Workspace setup cancelled before creation.');
    return answer.value.trim() || fallback;
  }
  try {
    const target = await ask('Language', ['typescript', 'rust', 'go', 'python'], 'typescript');
    const mode = await ask('Mode', ['managed', 'hybrid', 'architecture-only'], 'managed');
    const allowed = workspaceProfiles.filter((p) => p.target === target && p.mode === mode);
    if (!allowed.length)
      throw new Error('Choose a language and mode from backend workspace options.');
    const adapter =
      allowed.length === 1
        ? allowed[0]!.adapter
        : await ask(
            'Adapter',
            allowed.map((p) => p.adapter + ' = ' + p.host),
            'starter',
          );
    const profile = allowed.find((p) => p.adapter === adapter);
    if (!profile) throw new Error('Choose an adapter from backend workspace options.');
    if (mode === 'architecture-only') return workspaceChoice({ target, mode, adapter });
    const database = await ask('Database', profile.database, profile.database[0]);
    const frontends = profile.apps
      ? apps(
          await ask(
            'Apps',
            profile.admin
              ? ['none', 'admin', 'admin,storefront', 'names separated by commas']
              : ['none', 'storefront', 'dashboard names'],
            'none',
          ),
        )
      : [];
    const includeAdmin = frontends.includes('admin');
    const providers = includeAdmin
      ? target === 'typescript'
        ? ['builtin', 'custom']
        : ['builtin']
      : target === 'python'
        ? ['custom', 'builtin']
        : ['custom'];
    const auth =
      target === 'python' && providers.length === 1
        ? providers[0]!
        : await ask('Identity', providers, providers[0]!);
    return workspaceChoice({ target, mode, adapter, database, apps: frontends, auth });
  } finally {
    reader.close();
  }
}

async function selection(parsed: ParsedArguments, legacyDatabase: () => Promise<string>) {
  assertKnownOptions(parsed, [
    ...names,
    'mcp-profile',
    'config',
    'interactive',
    'json',
    'dry-run',
    'strict',
  ]);
  booleanOption(parsed, 'json');
  const file = stringOption(parsed, 'config');
  const interactive = booleanOption(parsed, 'interactive');
  const strict = booleanOption(parsed, 'strict');
  if (
    (file !== undefined && (interactive || strict)) ||
    ((file !== undefined || interactive) && names.some((n) => parsed.options.has(n)))
  )
    throw new Error('Choose workspace flags, --interactive or --config separately.');
  if (file !== undefined) {
    const info = await lstat(file);
    if (!info.isFile() || info.size > 65536)
      throw new Error('Expected a regular workspace config of at most 64 KiB.');
    let data: unknown;
    try {
      data = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      throw new Error('Expected a readable JSON workspace configuration.');
    }
    return workspaceChoice(data, true);
  }
  if (interactive) return { ...(await promptWorkspace()), ...(strict && { strict }) };
  const legacy = !['target', 'mode', 'adapter'].some((n) => parsed.options.has(n));
  const options = Object.fromEntries(names.map((name) => [name, stringOption(parsed, name)]));
  return workspaceChoice({
    ...options,
    ...(strict && { strict }),
    apps: apps(options['apps']),
    ...(legacy && { database: await legacyDatabase() }),
  });
}

async function templates(c: WorkspaceChoice) {
  if (c.mode === 'architecture-only' || (c.target === 'typescript' && c.adapter !== 'custom'))
    return {};
  if (typeof __SRIJIKA_PACKAGED__ !== 'undefined' && __SRIJIKA_PACKAGED__) {
    const data: unknown = JSON.parse(
      await readFile(new URL('./starter-' + c.target + '.json', import.meta.url), 'utf8'),
    );
    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      Object.values(data).some((v) => typeof v !== 'string')
    )
      throw new Error('Invalid bundled workspace starter.');
    return data as Record<string, string>;
  }
  return workspaceAssets(c.target);
}

export async function runWorkspaceCreate(
  parsed: ParsedArguments,
  target: string,
  legacyDatabase: () => Promise<string>,
) {
  const choice = await selection(parsed, legacyDatabase);
  const assets: Record<string, string> = await templates(choice);
  const files: Record<string, string> =
    choice.target === 'python'
      ? pythonStarter(choice, assets)
      : choice.target === 'rust'
        ? rustStarter(choice, assets)
        : choice.target === 'go'
          ? goStarter(choice, assets)
          : {};
  if (choice.target === 'typescript' && choice.adapter === 'custom') {
    for (const [file, content] of Object.entries(assets)) {
      if (file.startsWith('examples/node-http/'))
        files['apps/api/src/host/' + file.slice('examples/node-http/'.length)] = content;
    }
  }
  const profile = projectMcpProfile(stringOption(parsed, 'mcp-profile'));
  const connection = (root: string) => ({
    command: 'npx',
    args: projectMcpArguments(root, profile, 'backend,code'),
  });
  files['.mcp.json'] =
    JSON.stringify({ mcpServers: { 'srijika-project': connection('.') } }, null, 2) + '\n';
  files['.vscode/mcp.json'] =
    JSON.stringify(
      { servers: { 'srijika-project': { type: 'stdio', ...connection('${workspaceFolder}') } } },
      null,
      2,
    ) + '\n';
  if (assets['LICENSE']) files['SRIJIKA-LICENSE'] = assets['LICENSE'];
  files['README.md'] = choice.target === 'python' ? pythonGuide(choice) : workspaceGuide(choice);
  if (choice.strict) {
    files['README.md'] += [
      '',
      '## Strict verification',
      '',
      'Install dependencies first. Run this in a trusted checkout with the required compilers installed.',
      '',
      '    srijika workspace check . --strict' +
        (choice.target === 'python' ? ' --checker <absolute-path-to-pyright>' : ''),
      '',
      'The strict check includes ownership, import boundaries and language diagnostics. Keep the full test suite in CI.',
      '',
    ].join('\n');
  }
  if (booleanOption(parsed, 'dry-run')) {
    const scratch = await mkdtemp(join(tmpdir(), 'srijika-preview-'));
    try {
      const root = join(scratch, 'preview');
      await createConfiguredWorkspace(root, choice, files);
      const migration =
        choice.database === 'none'
          ? null
          : await planBackendMigration(join(root, 'apps/api'), {
              target: choice.target,
              dryRun: true,
            });
      console.log(JSON.stringify({ driver: choice.database, choice, migration }, null, 2));
      return 0;
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
  const output = await createConfiguredWorkspace(target, choice, files);
  console.log(JSON.stringify(output, null, 2));
  return 0;
}

function workspaceGuide(c: WorkspaceChoice) {
  const p = workspaceProfiles.find(
    (p) => p.target === c.target && p.mode === c.mode && p.adapter === c.adapter,
  )!;
  const commands = ['srijika backend check apps/api --architecture-only --target ' + c.target];
  if (c.mode !== 'architecture-only') {
    commands.splice(
      0,
      1,
      'srijika backend migrate plan apps/api --target ' + c.target + ' --dry-run',
    );
    if (c.target !== 'typescript')
      commands.push(
        'srijika backend generate apps/api --generator ' + c.target + '-postgres --dry-run',
      );
  }
  const text = [
    '# Backend workspace',
    '',
    c.target + ' · ' + c.mode + ' · ' + p.host,
    '',
    'Recreate this selection in a new folder with the same CLI version.',
    '',
    '    srijika backend workspace create ../copy --config ' + choiceFile,
    '',
    '## Check the project',
    '',
    ...commands.map((cmd) => '    ' + cmd),
    '',
  ];
  if (c.mode !== 'architecture-only') {
    text.push(
      'Review the migration plan and apply it to a development database before serving. Keep credentials outside the workspace.',
      '',
    );
    if (c.target !== 'typescript')
      text.push(
        'Source includes the initial generated bindings locally. On a fresh checkout, review the generation plan above and repeat it with --apply <planId> instead of --dry-run before building.',
        '',
      );
    if (c.database === 'sqlite' && c.target !== 'typescript')
      text.push(
        'Apply local migrations before starting. Run the binary from the workspace or API directory. Stop it before migration or transfer.',
        c.target === 'go'
          ? 'Build with CGO_ENABLED=1 and a C compiler.'
          : 'Building bundled SQLite requires a C compiler.',
        '',
        'Set the PostgreSQL runtime and migration URLs and review the transfer before switching.',
        '',
        '    srijika backend promote apps/api --target ' + c.target + ' --dry-run',
        '    srijika backend promote apps/api --target ' + c.target + ' --review <reviewId>',
        '',
        '[SQLite setup and transfer](https://srijika.com/reference/backend_native_sqlite/)',
        '',
      );
    if (c.target === 'go') text.push('    go build -mod=readonly -o orders ./apps/api/cmd/orders');
    if (c.target === 'rust')
      text.push('    cargo build --locked --manifest-path apps/api/Cargo.toml');
    if (c.target === 'typescript')
      text.push(
        '    pnpm install',
        ...(c.adapter === 'none'
          ? ['', 'Import openService from apps/api/direct.ts to dispatch requests in process.']
          : ['    pnpm --filter api dev']),
      );
    text.push('', 'The API lives in apps/api. Frontends import packages/api-client.', '');
  }
  return [...text, '[Workspace guide](https://srijika.com/reference/backend_selection/)', ''].join(
    '\n',
  );
}
