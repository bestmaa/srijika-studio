import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  lstat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const source = fileURLToPath(new URL('../', import.meta.url));
const name = 'srijika-language-support';
const publisher = 'srijika';
const id = publisher + '.' + name;
const editorVersion = '1.100.0';
const editorHash = '7a0bf28cca664b2514a383dd1e9391340039a5a6d554a499767ef3a916b5fe43';
const baselineHash = '448eac5bd5c96006edccc134faf84e76b442f3b4f1fa5a9483d258d4d737bad4';
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const [mode, destination, version] = process.argv.slice(2);
assert(
  mode && ['candidate', 'published', 'baseline'].includes(mode) && destination && version,
  'Expected candidate|published|baseline, artifact directory and extension version',
);
assert.match(version, /^\d+\.\d+\.\d+$/u);
assert.equal(process.platform + '-' + process.arch, 'linux-x64');
const output = resolve(destination);
const archive = name + '-' + version + '.vsix';
const scratch = await realpath(await mkdtemp(join(tmpdir(), 'sj-vsix-')));

async function download(url: string, maximum: number) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  assert.equal(response.status, 200, 'Unexpected download status');
  assert.equal(new URL(response.url).protocol, 'https:');
  assert(response.body);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, bytes);
    bytes += value.byteLength;
    assert(bytes <= maximum, 'Release download exceeds size limit');
    chunks.push(value);
  }
}

async function editorRoot() {
  const provided = process.env['SRIJIKA_VSCODE_DIR'];
  if (provided) return realpath(provided);
  const data = await download(
    'https://update.code.visualstudio.com/' + editorVersion + '/linux-x64/stable',
    180 * 1024 ** 2,
  );
  assert.equal(sha(data), editorHash, 'Verify the VS Code distribution before extraction');
  execFileSync('tar', ['-xzf', '-', '-C', scratch], { input: data });
  const editor = join(scratch, 'VSCode-linux-x64');
  if (
    process.env['GITHUB_ACTIONS'] === 'true' &&
    process.env['RUNNER_ENVIRONMENT'] === 'github-hosted'
  ) {
    await linkRunnerSandbox(editor);
  }
  return editor;
}

async function linkRunnerSandbox(editor: string) {
  // The downloaded archive belongs to the runner account. Chromium needs a trusted helper.
  const helper = '/opt/google/chrome/chrome-sandbox';
  assert.equal(await realpath(helper), helper);
  const file = await lstat(helper);
  assert(
    file.isFile() && file.uid === 0 && (file.mode & 0o7777) === 0o4755,
    'Unexpected sandbox helper',
  );
  const bundled = join(editor, 'chrome-sandbox');
  await rename(bundled, bundled + '.original');
  await symlink(helper, bundled);
}

async function publisherTool() {
  let entry = process.env['SRIJIKA_VSCE'];
  if (!entry) {
    const tools = join(scratch, 'tools');
    await mkdir(tools);
    await writeFile(join(tools, 'package.json'), '{"private":true}\n', { flag: 'wx' });
    execFileSync(
      'npm',
      [
        'install',
        '--prefix',
        tools,
        '--ignore-scripts',
        '--no-fund',
        '--no-audit',
        '--save-exact',
        '@vscode/vsce@3.9.2',
      ],
      {
        cwd: tools,
        timeout: 180000,
        env: {
          PATH: process.env['PATH'],
          HOME: tools,
          npm_config_userconfig: join(tools, '.npmrc'),
        },
      },
    );
    entry = join(tools, 'node_modules/@vscode/vsce/vsce');
  }
  const bin = await realpath(entry);
  const pin = JSON.parse(await readFile(join(dirname(bin), 'package.json'), 'utf8')) as {
    name: string;
    version: string;
  };
  assert.equal(pin.name, '@vscode/vsce');
  assert.equal(pin.version, '3.9.2');
  return bin;
}

async function packageCandidate() {
  const cwd = join(scratch, 'package');
  await mkdir(cwd);
  const files = [
    'package.json',
    'README.md',
    'LICENSE',
    'CHANGELOG.md',
    'media',
    'dist/extension.cjs',
    'dist/extension.cjs.map',
  ];
  await Promise.all(
    files.map((file) => cp(join(source, file), join(cwd, file), { recursive: true })),
  );
  const path = join(scratch, archive);
  execFileSync(
    process.execPath,
    [await publisherTool(), 'package', '--no-dependencies', '--out', path],
    {
      cwd,
      env: { PATH: process.env['PATH'], HOME: scratch },
      timeout: 90000,
    },
  );
  return path;
}

async function marketplace() {
  const page = await download(
    'https://marketplace.visualstudio.com/items?itemName=' + id,
    4 * 1024 ** 2,
  );
  const model = /<script\b[^>]*\bclass="jiContent"[^>]*>([\s\S]*?)<\/script>/u.exec(
    page.toString(),
  );
  assert(model, 'Cannot verify the Marketplace listing');
  const entry = JSON.parse(model[1]!) as {
    Resources: { PublisherName: string; ExtensionName: string; Version: string };
    Versions: { version: string }[];
  };
  assert.equal(entry.Resources.PublisherName, publisher);
  assert.equal(entry.Resources.ExtensionName, name);
  if (mode === 'published')
    assert.equal(entry.Resources.Version, version, 'Listing has not switched to this release');
  else
    assert(
      entry.Versions.some((item) => item.version === version),
      'Missing baseline in Marketplace history',
    );
  const path = join(scratch, 'marketplace.vsix');
  const url =
    'https://marketplace.visualstudio.com/_apis/public/gallery/publishers/' +
    publisher +
    '/vsextensions/' +
    name +
    '/' +
    version +
    '/vspackage';
  const data = await download(url, 32 * 1024 ** 2);
  if (mode === 'baseline') assert.equal(sha(data), baselineHash);
  await writeFile(path, data, { flag: 'wx' });
  return path;
}

async function payload(root: string) {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  assert.equal(manifest['name'], name);
  assert.equal(manifest['publisher'], publisher);
  assert.equal(manifest['version'], version);
  assert.equal(manifest['main'], './dist/extension.cjs');
  const xml = await readFile(join(root, '.vsixmanifest'), 'utf8');
  const identity = /<Identity\b[^>]*>/u.exec(xml)?.[0];
  assert(identity);
  for (const [key, value] of Object.entries({ Id: name, Version: version, Publisher: publisher })) {
    assert(identity.includes(' ' + key + '="' + value + '"'), 'Unexpected VSIX identity');
  }
  // The editor stamps installation-specific metadata. Hash the remaining manifest and every payload file.
  delete manifest['__metadata'];
  const files: Record<string, string> = Object.create(null) as Record<string, string>;
  files['package.json'] = sha(JSON.stringify(manifest));
  for (const file of await readdir(root, { recursive: true, withFileTypes: true })) {
    assert(!file.isSymbolicLink(), 'Symlink in extension');
    if (file.isDirectory()) continue;
    const path = join(file.parentPath, file.name);
    assert(file.isFile(), 'Unexpected entry in extension');
    const key = path.slice(root.length + 1);
    if (key === 'package.json' || key === '.vsixmanifest') continue;
    files[key] = sha(await readFile(path));
  }
  assert(files['dist/extension.cjs']);
  return files;
}

async function install(editor: string, path: string) {
  const cwd = await mkdtemp(join(scratch, 'run-'));
  const home = join(cwd, 'home');
  await mkdir(home);
  const env = {
    HOME: home,
    TMPDIR: cwd,
    XDG_RUNTIME_DIR: cwd,
    LANG: 'C.UTF-8',
    DONT_PROMPT_WSL_INSTALL: '1',
    PATH: '/usr/bin:/bin',
  };
  const flags = [
    '--user-data-dir=' + join(cwd, 'profile'),
    '--extensions-dir=' + join(cwd, 'extensions'),
  ];
  const cli = (...args: string[]) =>
    execFileSync(join(editor, 'bin/code'), [...flags, ...args], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 60000,
    }).trim();
  assert.equal(cli('--version').split('\n')[0], editorVersion);
  const list = () => cli('--list-extensions', '--show-versions');
  assert.equal(list(), '');
  cli('--install-extension', path);
  assert.equal(list(), id + '@' + version);
  const files = await payload(join(cwd, 'extensions', id + '-' + version));
  return { cwd, env, flags, files };
}

async function prepare(cwd: string) {
  const files: Record<string, string> = {
    'harness/package.json': JSON.stringify({
      name: 'workspace-check',
      publisher: 'local',
      version: '1.0.0',
      engines: { vscode: '^1.100.0' },
      main: './entry.cjs',
    }),
    'harness/entry.cjs': 'exports.activate = () => {};\n',
    'typescript/srijika.database.json': '{"version":1,"driver":"pglite"}',
    'typescript/src/features/orders/parts/cost.ts': 'export const cost = 1;\n',
  };
  if (mode !== 'baseline')
    Object.assign(files, {
      'go/srijika.go.json': '{"version":1}',
      'go/go.mod': 'module example.org/orders\ngo 1.22\n',
      'go/main.go': 'package main\n',
      'go/features/billing/entry.go': 'package billing\n',
      'go/features/orders/entry.go': 'package orders\n',
      'rust/srijika.rust.json': '{"version":1}',
      'rust/Cargo.toml': '[package]\nname="orders"\nversion="0.1.0"\nedition="2024"\n',
      'rust/src/lib.rs': 'pub fn start() {}\n',
    });
  const folders = (mode === 'baseline' ? ['typescript'] : ['typescript', 'go', 'rust']).map(
    (path) => ({ path }),
  );
  const settings = {
    'workbench.startupEditor': 'none',
    'update.mode': 'none',
    'extensions.autoUpdate': false,
    'extensions.autoCheckUpdates': false,
    'telemetry.telemetryLevel': 'off',
    'typescript.disableAutomaticTypeAcquisition': true,
  };
  files['Orders.code-workspace'] = JSON.stringify({ folders, settings });
  await Promise.all(
    Object.entries(files).map(async ([file, body]) => {
      await mkdir(dirname(join(cwd, file)), { recursive: true });
      await writeFile(join(cwd, file), body, { flag: 'wx' });
    }),
  );
  await build({
    entryPoints: [join(source, 'test/release-host.ts')],
    outfile: join(cwd, 'smoke.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['vscode'],
  });
}

async function smoke(editor: string, setup: Awaited<ReturnType<typeof install>>) {
  const { cwd, flags, env } = setup;
  await prepare(cwd);
  execFileSync(
    'timeout',
    [
      '-k',
      '8s',
      '150s',
      'xvfb-run',
      '-a',
      'dbus-run-session',
      '--',
      join(editor, 'code'),
      ...flags,
      '--disable-updates',
      '--disable-telemetry',
      '--disable-gpu',
      '--disable-crash-reporter',
      '--ozone-platform=x11',
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      '--extensionDevelopmentPath=' + join(cwd, 'harness'),
      '--extensionTestsPath=' + join(cwd, 'smoke.cjs'),
      join(cwd, 'Orders.code-workspace'),
    ],
    {
      cwd,
      timeout: 170000,
      stdio: 'pipe',
      encoding: 'utf8',
      env: {
        ...env,
        SRIJIKA_TEST_VERSION: version,
        SRIJIKA_TEST_BASELINE: mode === 'baseline' ? '1' : '0',
      },
    },
  );
  const report = JSON.parse(await readFile(join(cwd, 'smoke.json'), 'utf8')) as {
    version: string;
    id: string;
    vscode: string;
  };
  assert.equal(report.id, id);
  assert.equal(report.version, version);
  assert.equal(report.vscode, editorVersion);
  return report;
}

async function verify() {
  await mkdir(output, { recursive: true });
  if (mode === 'baseline') assert.equal(version, '0.11.0');
  const editor = await editorRoot();
  const original =
    mode === 'baseline'
      ? await marketplace()
      : mode === 'candidate'
        ? await packageCandidate()
        : join(output, archive);
  const bytes = await readFile(original);
  const checksum = sha(bytes);
  const line = checksum + '  ' + archive + '\n';
  if (mode === 'published')
    assert.equal(await readFile(original + '.sha256', 'utf8'), line, 'Candidate checksum mismatch');
  const candidate = await install(editor, original);
  if (mode === 'candidate')
    assert.equal(
      candidate.files['dist/extension.cjs'],
      sha(await readFile(join(source, 'dist/extension.cjs'))),
    );
  const payloadChecksum = sha(
    JSON.stringify(
      Object.entries(candidate.files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  );
  const expected = process.env['SRIJIKA_EDITOR_SHA256'];
  if (expected !== undefined)
    assert.equal(payloadChecksum, expected, 'Extension build differs from the tested candidate');
  let selected = candidate;
  let packageHash = checksum;
  if (mode === 'published') {
    const actual = await marketplace();
    packageHash = sha(await readFile(actual));
    selected = await install(editor, actual);
    assert.deepEqual(
      selected.files,
      candidate.files,
      'Marketplace extension payload differs from the release candidate',
    );
  }
  const report = {
    ...(await smoke(editor, selected)),
    mode,
    platform: 'linux-x64',
    sha256: packageHash,
    candidateChecksum: checksum,
    payloadChecksum,
    files: selected.files,
  };
  if (mode === 'candidate') {
    await writeFile(join(output, archive), bytes, { flag: 'wx' });
    await writeFile(join(output, archive + '.sha256'), line, { flag: 'wx' });
  }
  await writeFile(join(output, mode + '.json'), JSON.stringify(report, null, 2) + '\n', {
    flag: 'wx',
  });
  console.log(JSON.stringify(report));
}

try {
  await verify();
} finally {
  await rm(scratch, { recursive: true, force: true });
}
