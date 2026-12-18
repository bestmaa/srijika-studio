import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import {
  backendTarget,
  choiceFile,
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
  validateServiceWorkspace,
  workspaceChoice,
  type BackendTarget,
  type WorkspaceChoice,
  type ServiceWorkspace,
} from '@srijika/developer-engine';

const workspace = 'srijika.workspace.json';
const registry = 'srijika.bindings.json';
const database = 'srijika.database.json';
const go = 'srijika.go.json',
  rust = 'srijika.rust.json',
  python = 'srijika.python.json';
export const markers = new Set([workspace, choiceFile, registry, database, go, rust, python]);
export const ignored = new Set([...SRIJIKA_IGNORED_PROJECT_DIRECTORIES, 'release-bundles']);

export interface BackendProject {
  workspaceRoot: string;
  directory: string;
  root: string;
  marker: string;
  target: BackendTarget;
  mode: WorkspaceChoice['mode'];
  targets?: BackendTarget[];
  error?: string;
}

export function inside(root: string, file: string) {
  const path = relative(root, file);
  return !isAbsolute(path) && !path.split(sep).some((s) => s === '..' || ignored.has(s));
}

async function standalone(
  fs: SrijikaProjectFileSystem,
  names: Set<string>,
): Promise<Pick<BackendProject, 'target' | 'mode' | 'targets'>> {
  if (names.has(registry)) {
    const data: unknown = JSON.parse((await fs.readText(registry, 256 * 1024)).source);
    if (
      data &&
      typeof data === 'object' &&
      'targets' in data &&
      data.targets &&
      typeof data.targets === 'object'
    ) {
      const targets = Object.keys(data.targets);
      if (targets.length > 1) {
        const available = targets.map((t) => backendTarget(t));
        return { target: available[0]!, targets: available, mode: 'managed' };
      }
      if (targets.length) return { target: backendTarget(targets[0]), mode: 'managed' };
    }
  }
  const detected = [go, rust, python].filter((name) => names.has(name));
  if (detected.length > 1) throw new Error('Choose a single target in ' + choiceFile + '.');
  if (detected.length)
    return {
      target: names.has(go) ? 'go' : names.has(rust) ? 'rust' : 'python',
      mode: names.has(database) || names.has(registry) ? 'managed' : 'architecture-only',
    };
  return { target: 'typescript', mode: 'managed' };
}

async function project(
  folder: string,
  directory: string,
  names: Set<string>,
  groups: Map<string, Set<string>>,
) {
  const fs = await SrijikaProjectFileSystem.open(directory);
  let root = directory;
  let file = workspace;
  try {
    if (names.has(workspace)) {
      const entry = JSON.parse(
        (await fs.readText(workspace, 256 * 1024)).source,
      ) as ServiceWorkspace;
      if (entry?.version === 2) {
        validateServiceWorkspace(entry);
        const api = entry.apps.find((a) => a.kind === 'api')!;
        await fs.inspectDirectory(api.root);
        root = join(directory, api.root);
      } else if (names.size === 1) return;
    }
    if (names.has(choiceFile)) {
      file = choiceFile;
      const { target, mode } = workspaceChoice(
        JSON.parse((await fs.readText(file, 64 * 1024)).source),
        true,
      );
      return {
        root,
        workspaceRoot: folder,
        directory,
        marker: join(directory, file),
        target,
        mode,
      };
    }
    const local = groups.get(root) ?? names;
    file = [registry, database, go, rust, python].find((n) => local.has(n)) ?? workspace;
    if (file !== workspace && root !== directory) file = relative(directory, join(root, file));
    const selected = await standalone(
      root === directory ? fs : await SrijikaProjectFileSystem.open(root),
      local,
    );
    return { root, workspaceRoot: folder, directory, marker: join(directory, file), ...selected };
  } catch (error) {
    return {
      root,
      workspaceRoot: folder,
      directory,
      marker: join(directory, file),
      target: 'typescript' as const,
      mode: 'managed' as const,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function backendProjects(
  folder: string,
  paths: string[],
  log: (message: string) => void,
) {
  const fs = await SrijikaProjectFileSystem.open(folder);
  const groups = new Map<string, Set<string>>();
  for (const file of paths) {
    if (!inside(folder, file) || !markers.has(basename(file))) continue;
    try {
      await fs.inspectRegularFile(relative(folder, file).split(sep).join('/'));
      const dir = dirname(file);
      const names = groups.get(dir) ?? new Set<string>();
      groups.set(dir, names.add(basename(file)));
    } catch (error) {
      log('Skipping inaccessible backend marker: ' + String(error));
    }
  }
  const found = new Map<string, BackendProject>();
  for (const [directory, names] of [...groups].sort(([a], [b]) => a.length - b.length)) {
    if (found.has(directory)) continue;
    try {
      const entry = await project(folder, directory, names, groups);
      if (entry) found.set(entry.root, entry);
    } catch (error) {
      log('Skipping inaccessible backend: ' + String(error));
    }
  }
  return [...found.values()];
}

export function projectForFile(projects: BackendProject[], file: string) {
  return projects
    .filter((p) => inside(p.directory, file))
    .sort((a, b) => b.directory.length - a.directory.length)[0];
}
