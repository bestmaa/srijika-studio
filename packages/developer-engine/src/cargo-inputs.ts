import { posix } from 'node:path';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES as ignored,
  SrijikaProjectFileSystem,
} from './project-filesystem.js';
import { disclosurePolicy } from './disclosure.js';
import { digest } from './backend/impact.js';
import { checkPath } from './workspace-markers.js';
import type { CargoUnknown } from './cargo-model.js';

const config = 'srijika.disclosure.json';
const metadata = new Set([
  'Cargo.toml',
  'Cargo.lock',
  'rust-toolchain',
  'rust-toolchain.toml',
  'config.toml',
  'config',
  config,
]);

export async function cargoInputs(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const { files, stats } = await fs.walkFilesWithStats([''], {
    maximumFiles: 4096,
    maximumEntries: 65536,
    maximumDirectories: 8192,
    maximumDepth: 20,
    ignoredDirectoryNames: ignored,
    allowIgnoredDirectorySymlinks: true,
    acceptFile: (name) => metadata.has(name) || name.endsWith('.rs'),
  });
  const rules = [{ prefix: '', policy: await disclosurePolicy(fs.root) }];
  const hashes = new Map<string, string>(),
    sources = new Map<string, string>();
  const unknown: CargoUnknown[] = [];
  const seen = new Set<string>();
  function issue(file: string, reason: string) {
    const key = file + '\n' + reason;
    if (seen.has(key)) return;
    if (seen.size === 1024) throw new Error('Too many incomplete Cargo mappings.');
    seen.add(key);
    unknown.push({ file, reason });
  }
  for (const { relativePath: file } of files) {
    if (!file.endsWith('/' + config)) continue;
    if (rules.length >= 64) throw new Error('Too many nested disclosure policies.');
    const prefix = posix.dirname(file);
    rules.push({ prefix: prefix + '/', policy: await disclosurePolicy(fs.resolve(prefix)) });
  }
  const active = rules.filter(({ policy }, i) => !i || policy.revision);
  const allows = (value: string) => active.every(({ policy }) => policy.allowsText(value));
  let bytes = 0;
  for (const { relativePath: file, absolutePath } of files) {
    if (posix.basename(file) === config) continue;
    if (
      ['config', 'config.toml'].includes(posix.basename(file)) &&
      posix.basename(posix.dirname(file)) !== '.cargo'
    )
      continue;
    checkPath(file);
    if (
      !active.every(
        ({ prefix, policy }) =>
          !file.startsWith(prefix) || policy.allowsPath(file.slice(prefix.length)),
      )
    ) {
      issue('[withheld]', 'disclosure');
      continue;
    }
    if (stats.get(absolutePath)?.nlink !== 1) throw new Error('Unsupported hard link.');
    const { source, size } = await fs.readText(
      file,
      file.endsWith('.rs') || file.endsWith('.toml') ? 256 * 1024 : 1024 * 1024,
    );
    if ((bytes += size) > 16 * 1024 * 1024) throw new Error('Cargo scan exceeds 16 MiB.');
    hashes.set(file, digest(source));
    sources.set(file, source);
  }
  const policy = rules.map((r) => r.policy.revision);
  const revision = (paths: string[]) =>
    digest(JSON.stringify([policy, paths.map((file) => [file, hashes.get(file)])]));
  return { sources, unknown, issue, revision, allows };
}
export type CargoInputs = Awaited<ReturnType<typeof cargoInputs>>;
