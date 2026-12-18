import { parser } from '@lezer/python';
import { choiceFile, workspaceChoice } from '../workspace-choice.js';
import { bindingFile } from '../binding-plan.js';
import { parsePython } from '../python-syntax.js';
import type { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import type { Providers } from './module-providers.js';
import { readCurrent } from './files.js';
import { access } from './native-python/access.js';

export function moduleChoice(input: unknown) {
  if (!input || typeof input !== 'object' || !('target' in input) || input.target !== 'python')
    return workspaceChoice(input, true);
  const config = input as Record<string, unknown>;
  const keys = ['version', 'target', 'mode', 'adapter', 'database', 'auth', 'apps'];
  const apps = config['apps'];
  const mode = config['mode'],
    database = config['database'];
  const adapter = config['adapter'];
  if (
    Object.keys(config).some((key) => !keys.includes(key)) ||
    config['version'] !== 1 ||
    (mode !== 'managed' && mode !== 'hybrid') ||
    (database !== 'sqlite' && database !== 'postgres') ||
    (adapter !== 'starter' && adapter !== 'custom' && adapter !== 'none') ||
    config['auth'] !== 'builtin' ||
    !Array.isArray(apps) ||
    apps.length > 1 ||
    (apps.length === 1 && (apps[0] !== 'admin' || adapter === 'none'))
  )
    throw new Error(
      'Python modules require a managed or hybrid API with builtin auth in ' + choiceFile + '.',
    );
  return { target: 'python', mode, database, auth: 'builtin', adapter, apps } as const;
}

export async function hasPythonTarget(fs: SrijikaProjectFileSystem, prefix: string) {
  const source = await readCurrent(fs, prefix + bindingFile);
  if (!source) return false;
  const manifest = JSON.parse(source) as { targets?: Record<string, unknown> } | null;
  return !!manifest?.targets?.['python'] && !manifest.targets['typescript'];
}

function valid(path: string, source: string) {
  const facts = parsePython({ path, source });
  return !facts.diagnostics.length && facts.meaningfulLines.length <= 28;
}

export async function pythonIdentityHost(fs: SrijikaProjectFileSystem) {
  for (const path of ['src/main.py', 'src/app.py']) {
    const source = await readCurrent(fs, path);
    if (!source || !valid(path, source)) continue;
    const imports = new Set<string>(),
      calls = new Set<string>();
    parser.parse(source).iterate({
      enter(node) {
        const text = source.slice(node.from, node.to);
        if (node.name === 'ImportStatement') imports.add(text.replaceAll(/\s+/gu, ' '));
        if (node.name === 'CallExpression' && node.node.firstChild?.name === 'VariableName')
          calls.add(source.slice(node.from, node.node.firstChild.to));
      },
    });
    if (
      ['identity.with_identity', 'roles.Roles'].every((key) => {
        const [module, name] = key.split('.') as [string, string];
        return (
          calls.has(name) &&
          [...imports].some(
            (line) =>
              line.startsWith('from srijika_service.' + module + ' import ') &&
              line
                .slice(line.indexOf(' import ') + 8)
                .replaceAll(/[()]/gu, '')
                .split(',')
                .map((x) => x.trim())
                .includes(name),
          )
        );
      })
    )
      return [path, source];
  }
  throw new Error('Use the built-in with_identity and Roles in src/main.py or src/app.py.');
}

export async function pythonFactory(
  fs: SrijikaProjectFileSystem,
  file: string,
  symbol: string,
  error: string,
) {
  if (
    !/^src\/shared\/(?!(?:modules|node_modules)\b)[a-zA-Z][a-zA-Z0-9_]*(?:\/__init__)?\.py$/u.test(
      file,
    ) ||
    !/^[a-zA-Z][a-zA-Z0-9_]*$/u.test(symbol) ||
    !(await fs.isRegularFile(file))
  )
    throw new Error(error);
  const alias = file.endsWith('/__init__.py')
    ? file.replace('/__init__.py', '.py')
    : file.replace(/\.py$/u, '/__init__.py');
  const name = file.split('/')[2]!.replace(/\.py$/u, '');
  if (
    (await fs.isRegularFile(alias)) ||
    !valid('src/example.py', 'from shared.' + name + ' import ' + symbol + '\n')
  )
    throw new Error(error);
  const { source } = await fs.readText(file, 256 * 1024);
  const facts = parsePython({ path: file, source });
  const definitions = parser
    .parse(source)
    .topNode.getChildren('FunctionDefinition')
    .filter((def) => {
      const name = def.getChild('VariableName');
      return name && source.slice(name.from, name.to) === symbol;
    });
  const fn = definitions[0];
  if (
    definitions.length !== 1 ||
    !fn ||
    !/^def\s+\w+\s*\(\s*\)/u.test(source.slice(fn.from, fn.to)) ||
    !facts.exports.has(symbol) ||
    facts.diagnostics.length ||
    facts.meaningfulLines.length > 28
  )
    throw new Error(error);
  return source;
}

const rights: Record<string, string[]> = {
  file_upload: ['files.read', 'files.write'],
  notifications: ['notifications.send', 'notifications.deliver'],
  inventory: ['inventory.read', 'inventory.write'],
  reporting: ['reports.read', 'reports.write'],
};
const classes = {
  files: 'file_upload.Storage',
  queue: 'notifications.Queue',
  delivery: 'notifications.Delivery',
  cache: 'settings.Cache',
} as const;
function factories(providers: Providers) {
  const imports: string[] = [],
    wrappers: string[] = [];
  for (const name of Object.keys(classes) as (keyof Providers)[]) {
    const factory = providers[name];
    if (!factory) continue;
    const module = factory.file.split('/')[2]!.replace(/\.py$/u, '');
    imports.push('from shared.' + module + ' import ' + factory.symbol + ' as _' + name);
    const [owner, type] = classes[name].split('.') as [string, string];
    imports.push('from .' + owner + ' import ' + type);
    wrappers.push('', 'def ' + name + '() -> ' + type + ':', '    return _' + name + '()');
  }
  if (!imports.length) return;
  return [...imports, ...wrappers, ''].join('\n');
}

export async function pythonRegistration(
  fs: SrijikaProjectFileSystem,
  prefix: string,
  active: string[],
  providers: Providers,
  add: (path: string, source: string) => Promise<void>,
) {
  const base = 'src/shared/modules/';
  for (const path of [
    'src/shared.py',
    'src/shared/modules.py',
    ...active.map((name) => base + name + '.py'),
  ]) {
    if (await fs.isRegularFile(prefix + path))
      throw new Error('Resolve the Python module conflict in ' + path + '.');
  }
  await add(base + '_access.py', access);
  const permissions = active.flatMap((name) => rights[name] ?? []);
  const exports = active.slice().sort();
  const sources = factories(providers);
  if (sources) {
    await add(base + 'providers.py', sources);
    exports.push('providers');
  }
  await add(
    base + '__init__.py',
    [
      'from ._access import Access as Access',
      ...exports.map((name) => 'from . import ' + name + ' as ' + name),
      '',
      'PERMISSIONS: tuple[str, ...] = (',
      ...permissions.map((p) => '    ' + JSON.stringify(p) + ','),
      ')',
      '',
    ].join('\n'),
  );
  return {
    registration:
      'Regenerate with --generator python. Call the private operations from your authenticated host.',
  };
}
