import { execFile } from 'node:child_process';
import { isAbsolute, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
const execute = promisify(execFile);

function local(root: string, file: string) {
  if (!isAbsolute(file)) throw new Error('The native tool returned an invalid source path.');
  const path = relative(root, file);
  if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) return;
  return path.split(sep).join('/');
}

async function goFiles(root: string) {
  const { stdout } = await execute(
    'go',
    ['list', '-mod=readonly', '-json=Dir,GoFiles,CgoFiles', './...'],
    {
      cwd: root,
      windowsHide: true,
      timeout: 300000,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  const files: string[] = [];
  // Each package is a top-level JSON object. String newlines are escaped.
  for (const record of stdout.trim().split(/\r?\n(?=\{)/u)) {
    const pkg = JSON.parse(record) as { Dir: string; GoFiles?: string[]; CgoFiles?: string[] };
    for (const file of [...(pkg.GoFiles ?? []), ...(pkg.CgoFiles ?? [])])
      files.push(join(pkg.Dir, file));
  }
  return files;
}

async function cargoTargets(root: string) {
  const { stdout } = await execute(
    'cargo',
    ['metadata', '--locked', '--no-deps', '--format-version', '1'],
    {
      cwd: root,
      windowsHide: true,
      timeout: 300000,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  const metadata = JSON.parse(stdout) as {
    packages: { manifest_path: string; targets: { src_path: string }[] }[];
  };
  return metadata.packages
    .filter((pkg) => local(root, pkg.manifest_path))
    .flatMap((pkg) => pkg.targets.map((t) => t.src_path));
}

export async function nativeCoverage(
  root: string,
  target: 'go' | 'rust',
  paths: readonly string[],
) {
  const files = target === 'go' ? await goFiles(root) : await cargoTargets(root);
  const seen = new Set(paths);
  const uncovered = new Set<string>();
  for (const file of files) {
    const path = local(root, file);
    if (!path) throw new Error('A native source is outside the checked root.');
    if (!seen.has(path)) uncovered.add(path);
  }
  if (!files.length) throw new Error('No native inputs were available for coverage verification.');
  const hint =
    target === 'go'
      ? 'Match the build tags, OS and architecture in srijika.go.json.'
      : 'Move the target into the checked source tree or verify the target with its own project profile.';
  return {
    count: new Set(files).size,
    details: [...uncovered]
      .sort()
      .map((file) => file + ' is outside the architecture scan. ' + hint),
  };
}
