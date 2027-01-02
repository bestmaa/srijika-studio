export interface ParsedArguments {
  positionals: readonly string[];
  options: ReadonlyMap<string, string | true>;
}

const ALIASES: Readonly<Record<string, string>> = Object.freeze({
  h: 'help',
  v: 'version',
  p: 'project',
});
const BOOLEAN_OPTIONS = new Set([
  'help',
  'version',
  'install',
  'interactive',
  'list',
  'json',
  'suggestions',
  'dry-run',
  'hook',
  'store',
  'logic',
  'api',
  'types',
  'react-query',
  'react',
  'routes-verified',
  'visual-verified',
  'verify',
  'watch',
  'graph',
  'record',
  'no-record',
  'require-live',
  'working-tree',
  'untracked',
  'quality',
  'estimate',
  'compact',
  'compact-v2',
  'cargo',
  'evidence',
  'memory',
  'query-decisions',
  'query-usage',
  'stats',
  'strict',
  'headless',
  'schema',
  'locations',
  'architecture-only',
  'summary',
  'storage',
  'no-activity',
  'report',
  'investigate',
  'check-packages',
  'incremental',
  'full',
  'check-js',
  'bundle',
  'layout-only',
  'code',
  'visual',
  'all',
  'no-install',
  'no-open',
  'no-vscode',
  'no-studio',
  'no-extension',
]);

export function parseSrijikaArguments(args: readonly string[], command?: string): ParsedArguments {
  const positionals: string[] = [];
  const options = new Map<string, string | true>();
  let duplicate: string | undefined;
  let positionalOnly = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index] ?? '';
    if (positionalOnly) {
      positionals.push(argument);
      continue;
    }
    if (argument === '--') {
      positionalOnly = true;
      continue;
    }
    if (!argument.startsWith('-') || argument === '-') {
      positionals.push(argument);
      continue;
    }
    const long = argument.startsWith('--') ? argument.slice(2) : ALIASES[argument.slice(1)];
    if (!long) throw new Error(`Unknown option: ${argument}`);
    const equals = long.indexOf('=');
    const option = long.split('=', 1)[0]!;
    if (options.has(option) && ['app', 'mcp-profile', 'note'].includes(option))
      throw new Error('Duplicate option: --' + option);
    if (options.has(option)) duplicate ??= option;
    if (equals >= 0) {
      const name = long.slice(0, equals);
      const value = long.slice(equals + 1);
      if (!name || !value) throw new Error(`Invalid option: ${argument}`);
      options.set(name, value);
      continue;
    }
    if (BOOLEAN_OPTIONS.has(long) || (command === 'performance' && long === 'preview')) {
      options.set(long, true);
      continue;
    }
    const next = args[index + 1];
    if (
      next !== undefined &&
      (!next.startsWith('-') || (command === 'expand' && long === 'page' && next === '-'))
    ) {
      options.set(long, next);
      index += 1;
    } else {
      options.set(long, true);
    }
  }
  if (
    duplicate &&
    ((positionals[0] === 'workspace' && positionals[1] === 'create') ||
      positionals[0] === 'sync' ||
      (command === 'create' && options.has('blueprint')) ||
      command === 'work' ||
      command === 'guard' ||
      command === 'pack' ||
      command === 'game' ||
      (command === 'add' && positionals[0] === 'level') ||
      command === 'performance' ||
      command === 'context' ||
      command === 'expand' ||
      command === 'usage' ||
      command === 'change-context' ||
      command === 'verification-plan' ||
      command === 'memory' ||
      command === 'goals' ||
      command === 'claims' ||
      command === 'live' ||
      command === 'focus' ||
      command === 'worktrees' ||
      command === 'artifacts' ||
      command === 'module' ||
      command === 'wasm' ||
      command === 'sdk' ||
      command === 'library' ||
      (command === 'workspace' &&
        ['build', 'dev', 'bind', 'contracts', 'graph', 'check', 'inspect'].includes(
          positionals[0] ?? '',
        )))
  )
    throw new Error('Duplicate option: --' + duplicate);
  return Object.freeze({ positionals: Object.freeze(positionals), options });
}

export function stringOption(parsed: ParsedArguments, name: string): string | undefined {
  const value = parsed.options.get(name);
  if (value === undefined) return undefined;
  if (value === true) throw new Error(`--${name} requires a value.`);
  return value;
}

export function booleanOption(parsed: ParsedArguments, name: string): boolean {
  const value = parsed.options.get(name);
  if (value === undefined) return false;
  if (value !== true) throw new Error(`--${name} does not accept a value.`);
  return true;
}

export function assertKnownOptions(parsed: ParsedArguments, allowed: readonly string[]): void {
  const known = new Set(allowed);
  const unknown = [...parsed.options.keys()].filter((name) => !known.has(name));
  if (unknown.length > 0) throw new Error(`Unknown option: --${unknown[0]}`);
}
