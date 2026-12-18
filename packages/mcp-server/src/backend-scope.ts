import {
  choiceFile,
  findSrijikaWorkspaceRoot,
  serviceWorkspaceAt,
  SrijikaProjectFileSystem,
  workspaceChoice,
  type BackendTarget,
  type WorkspaceChoice,
  type WorkspaceTarget,
} from '@srijika/developer-engine';

class ScopeError extends Error {}
export function scopeFailure(error: unknown) {
  return error instanceof ScopeError ? error.message : undefined;
}
export const backendMarkers = [
  'srijika.workspace.json',
  choiceFile,
  'srijika.database.json',
  'srijika.bindings.json',
  'srijika.rust.json',
  'srijika.go.json',
  'srijika.python.json',
];
export interface BackendScope {
  target: WorkspaceTarget;
  mode: WorkspaceChoice['mode'];
  apiRoot: string;
  prefix: string;
  standalone: boolean;
}
function supported(value: unknown): WorkspaceTarget {
  if (value === 'typescript' || value === 'go' || value === 'rust' || value === 'python')
    return value;
  throw new ScopeError('No analyzer for this target. Choose typescript, rust, go or python.');
}

async function savedChoice(fs: SrijikaProjectFileSystem) {
  if (!(await fs.isRegularFile(choiceFile))) return;
  const content = await fs.readText(choiceFile, 64 * 1024);
  try {
    return workspaceChoice(JSON.parse(content.source), true);
  } catch {
    throw new ScopeError('Check the selected backend in srijika.backend.json.');
  }
}

async function selection(fs: SrijikaProjectFileSystem, requested?: BackendTarget) {
  const [bindings, db, go, rust, python] = await Promise.all(
    [
      'srijika.bindings.json',
      'srijika.database.json',
      'srijika.go.json',
      'srijika.rust.json',
      'srijika.python.json',
    ].map((file) => fs.isRegularFile(file)),
  );
  if (bindings) {
    const { source } = await fs.readText('srijika.bindings.json', 256 * 1024);
    let config: unknown;
    try {
      config = JSON.parse(source);
    } catch {
      throw new ScopeError('Check the JSON in srijika.bindings.json.');
    }
    if (
      config &&
      typeof config === 'object' &&
      'targets' in config &&
      config.targets &&
      typeof config.targets === 'object'
    ) {
      const names = Object.keys(config.targets);
      if (names.length > 1 && !requested)
        throw new ScopeError('Select a target for this multi-target API.');
      const target = supported(requested ?? names[0]);
      if (!names.includes(target))
        throw new ScopeError('The requested target has no binding registry.');
      return { target, mode: 'managed' as const };
    }
  }
  const choices: WorkspaceTarget[] = [];
  if (go) choices.push('go');
  if (rust) choices.push('rust');
  if (python) choices.push('python');
  if (!choices.length) {
    if (!db && !bindings) throw new ScopeError('No initialized backend at the selected root.');
    choices.push('typescript');
  }
  if (choices.length > 1 && !requested)
    throw new ScopeError('Choose a target for this multi-target API.');
  const target = supported(requested ?? choices[0]);
  if (!choices.includes(target))
    throw new ScopeError('Target does not match the selected project.');
  return {
    target,
    mode: db || bindings ? ('managed' as const) : ('architecture-only' as const),
  };
}

export async function backendScope(root: string, requested?: BackendTarget): Promise<BackendScope> {
  const fs = await SrijikaProjectFileSystem.open(root);
  const parent = await findSrijikaWorkspaceRoot(fs.root).catch((error: unknown) => {
    if (error instanceof Error && error.message.startsWith('No srijika.workspace.json was found'))
      return;
    throw new ScopeError('Cannot verify the service workspace boundary.');
  });
  if (parent && parent !== fs.root)
    throw new ScopeError('Select the service workspace root for this MCP server.');
  const workspace = await fs.isRegularFile('srijika.workspace.json');
  const entry = workspace
    ? await serviceWorkspaceAt(fs.root).catch(() => {
        throw new ScopeError('Check the service workspace and its API.');
      })
    : null;
  const api = entry?.workspace.apps.find((app) => app.kind === 'api');
  if (workspace && (!api || entry?.root !== fs.root))
    throw new ScopeError('Check the service workspace and its API.');
  const apiRoot = api ? fs.resolve(api.root) : fs.root;
  const choice = entry?.choice ?? (await savedChoice(fs));
  const { target, mode } =
    choice ?? (await selection(await SrijikaProjectFileSystem.open(apiRoot), requested));
  if (requested && requested !== target)
    throw new ScopeError('Target does not match the selected project.');
  return { target, mode, apiRoot, prefix: api ? api.root + '/' : '', standalone: !workspace };
}
