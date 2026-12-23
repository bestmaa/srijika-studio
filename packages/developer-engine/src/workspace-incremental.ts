import { createHash } from 'node:crypto';
import { sep } from 'node:path';
import ts from 'typescript';
import { privateCacheFile } from './backend/impact-cache-storage.js';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
} from './project-filesystem.js';
import { SRIJIKA_PACKAGE_VERSION } from './workspace.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

// Always invalidate for the workspace, shared packages, API and configuration.
// Each frontend's own source and resolved dependencies are observed by its host.
async function sharedInputs(root: string, frontends: readonly string[]) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const files = await fs.walkFiles([''], {
    maximumFiles: 16384,
    maximumEntries: 65536,
    maximumDirectories: 8192,
    ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
    allowIgnoredDirectorySymlinks: true,
    acceptFile: (name) =>
      /\.(?:[cm]?[jt]sx?|jsonc?|ya?ml|lock|toml|go|rs|py|mod|sum)$/iu.test(name),
  });
  const prefixes = frontends.map((path) => fs.resolve(path) + sep);
  const inputs = createHash('sha256');
  let remaining = 64 * 1024 * 1024;
  for (const { relativePath, absolutePath } of files) {
    if (
      /\.[cm]?[jt]sx?$/iu.test(relativePath) &&
      !/\.(?:d|config)\.[cm]?[jt]sx?$/iu.test(relativePath) &&
      prefixes.some((prefix) => absolutePath.startsWith(prefix))
    )
      continue;
    const { source, size } = await fs.readText(relativePath, Math.min(remaining, 4 * 1024 * 1024));
    remaining -= size;
    inputs.update(JSON.stringify([relativePath, hash(source)]));
  }
  return inputs.digest('hex');
}

export async function incrementalWorkspaceChecks(root: string, frontends: readonly string[]) {
  if (process.env['CI'] && process.env['CI'] !== 'false') return;
  const shared = await sharedInputs(root, frontends).catch(() => undefined);
  if (!shared) return;
  return (project: string) => new TypeScriptVerification(project, shared);
}

export class TypeScriptVerification {
  reused = false;
  readonly #inputs = createHash('sha256');
  readonly #key: string;
  #reads = 0;

  constructor(project: string, shared: string) {
    this.#key = 'strict-' + hash(project);
    this.#inputs.update(
      JSON.stringify([
        1,
        this.#key,
        shared,
        SRIJIKA_PACKAGE_VERSION,
        ts.version,
        process.version,
        process.platform,
      ]),
    );
  }

  // Build a fresh program even on cache hits. Record resolution probes as well
  // as file contents so new aliases, installed types and package exports count.
  host(options: ts.CompilerOptions) {
    const host = ts.createCompilerHost(options);
    const track =
      <Args extends unknown[], Result>(name: string, read: (...args: Args) => Result) =>
      (...args: Args) => {
        const value = read(...args);
        this.#reads++;
        this.#inputs.update(
          JSON.stringify([name, args, typeof value === 'string' ? hash(value) : value]),
        );
        return value;
      };
    host.readFile = track('read', host.readFile.bind(host));
    host.fileExists = track('file', host.fileExists.bind(host));
    if (host.directoryExists)
      host.directoryExists = track('directory', host.directoryExists.bind(host));
    if (host.getDirectories)
      host.getDirectories = track('directories', host.getDirectories.bind(host));
    if (host.realpath) host.realpath = track('path', host.realpath.bind(host));
    if (host.readDirectory) host.readDirectory = track('list', host.readDirectory.bind(host));
    return host;
  }

  async diagnostics(program: ts.Program) {
    const full = () => ts.getPreEmitDiagnostics(program);
    if (program.getProjectReferences()?.length || !this.#reads) return full();
    const disk = await privateCacheFile(this.#key, false).catch(() => undefined);
    if (!disk) return full();
    const reads = this.#reads;
    const fingerprint = this.#inputs
      .copy()
      .update(JSON.stringify([program.getCompilerOptions(), program.getRootFileNames()]))
      .digest('hex');
    if (disk.original === fingerprint) {
      this.reused = true;
      return [];
    }
    const diagnostics = full();
    // A late filesystem read means program construction alone cannot prove
    // equivalence. Keep that unit on the full path.
    if (!diagnostics.length && reads === this.#reads)
      await disk.save(fingerprint).catch(() => undefined);
    return diagnostics;
  }
}
