import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendSource } from './analyzer.js';
import { missingReturnTypes } from './python-annotations.js';
import { pythonTypeCommand, type PythonTypeChecker } from './python-type-adapter.js';
import { typeDiagnostics } from './python-type-diagnostics.js';
import { pythonSources } from './python-workspace.js';

const generated = '.srijika/generated/backend/python';
async function typeSources(fs: SrijikaProjectFileSystem) {
  const input = await pythonSources(fs, true);
  const extra = await fs.walkFiles(['typings', generated], {
    maximumFiles: 2048,
    ignoredDirectoryNames: new Set(['__pycache__', '.git', 'node_modules']),
    acceptFile: (name) => /\.pyi?$/u.test(name),
  });
  let bytes = input.reduce((sum, file) => sum + Buffer.byteLength(file.source), 0);
  for (const { relativePath: path } of extra) {
    if (path.endsWith('.py') && !path.startsWith(generated + '/')) continue;
    const { source, size } = await fs.readText(path, 1024 * 1024);
    bytes += size;
    if (bytes > 32 * 1024 * 1024 || input.length >= 4096)
      throw new Error('Python type inputs exceed the scan limits.');
    input.push({ path, source });
  }
  if (!input.some((file) => file.path.endsWith('.py')))
    throw new Error('No Python sources. Select a project with .py files.');
  return input;
}

// Keep generated modules visible to checkers that automatically exclude dot directories.
function snapshot(inputs: BackendSource[]) {
  const originals = new Map<string, string>();
  const staged = inputs.map(({ path, source }) => {
    const local = path.startsWith(generated + '/')
      ? 'generated/' + path.slice(generated.length + 1)
      : 'app/' + path;
    originals.set(local, path);
    return { path: local, source };
  });
  return { originals, staged };
}

async function prepare(directory: string, inputs: BackendSource[]) {
  const include: string[] = [];
  for (const { path, source } of inputs) {
    if (/[:\\\r\n*?]/u.test(path)) throw new Error('Expected a literal Python source path.');
    const file = join(directory, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source, { flag: 'wx' });
    include.push(path);
  }
  const project = join(directory, 'pyrightconfig.json');
  const config = {
    include,
    extraPaths: ['app', 'app/src', 'generated'],
    stubPath: 'app/typings',
    pythonVersion: '3.11',
    typeCheckingMode: 'strict',
    reportMissingParameterType: 'error',
    reportMissingModuleSource: 'none',
    reportMissingTypeStubs: 'error',
    useLibraryCodeForTypes: false,
  };
  await mkdir(join(directory, 'app/typings'), { recursive: true });
  await writeFile(project, JSON.stringify(config), { flag: 'wx' });
  return project;
}

export async function inspectPythonTypes(root: string, checker: PythonTypeChecker | string) {
  const check = typeof checker === 'string' ? pythonTypeCommand(checker) : checker;
  const inputs = await typeSources(await SrijikaProjectFileSystem.open(root));
  const temp = await mkdtemp(join(tmpdir(), 'srijika-types-'));
  try {
    const directory = await realpath(temp);
    const { originals, staged } = snapshot(inputs);
    const project = await prepare(directory, staged);
    const { status, report } = await check({ directory, project });
    const diagnostics = [
      ...inputs.flatMap(missingReturnTypes),
      ...typeDiagnostics(directory, staged, status, report).map((d) => ({
        ...d,
        file: originals.get(d.file)!,
      })),
    ];
    diagnostics.sort(
      (a, b) => a.file.localeCompare(b.file) || a.start - b.start || a.code.localeCompare(b.code),
    );
    return {
      target: 'python' as const,
      profile: 'strict' as const,
      files: inputs.map((s) => s.path),
      diagnostics,
    };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
