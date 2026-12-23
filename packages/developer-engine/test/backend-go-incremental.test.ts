import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { analyzeGoProject } from '../src/backend/go-analyzer.js';
import { inspectGoIncremental } from '../src/backend/go-incremental.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';

const mod = 'module shop.test/app\n\ngo 1.22\n';
const leaf = 'package leaf\nconst Value = 1\n';
const callers = ['.', 'service'];
const chain = ['.', 'leaf', 'service'];
const all = ['.', 'leaf', 'other', 'service'];
const uses = (name: string, dependency: string) =>
  'package ' + name + '\nimport _ "shop.test/app/' + dependency + '"\n';

async function fixture() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'go-incremental-')));
  const cache = join(parent, 'cache');
  const root = join(parent, 'project');
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(parent, { recursive: true, force: true });
  });
  await mkdir(cache);
  vi.stubEnv('XDG_CACHE_HOME', cache);
  async function write(file: string, content: string) {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  await write('go.mod', mod);
  await write('main.go', uses('main', 'service'));
  await write('service/api.go', 'package service\n');
  await write('service/deps.go', uses('service', 'leaf'));
  await write('leaf/value.go', leaf);
  await write('other/log.go', 'package other\n');
  async function check(checked: string[], reused: string[] = []) {
    const { incremental, ...report } = await inspectGoIncremental(root);
    const full = await analyzeGoProject(await SrijikaProjectFileSystem.open(root));
    expect(report).toEqual(full.report);
    expect(incremental.checkedPackages).toEqual(checked);
    expect(incremental.reusedPackages).toEqual(reused);
    return report.diagnostics.map((d) => d.code);
  }
  return { cache, write, check, remove: (file: string) => rm(join(root, file)) };
}

it('checks only the edited package and its transitive importers while retaining unrelated errors', async () => {
  const { check, write } = await fixture();
  await write('other/log.go', 'package other\n' + 'const _ = 1\n'.repeat(28));
  const error = ['backend/line-limit'];
  expect(await check(all)).toEqual(error);
  expect(await check([], all)).toEqual(error);
  await write('leaf/value.go', leaf.replace('1', '2'));
  expect(await check(chain, ['other'])).toEqual(error);
  await write('service/deps.go', uses('service', 'other'));
  await check(callers, ['leaf', 'other']);
  await write('leaf/value.go', leaf);
  await check(['leaf'], ['.', 'other', 'service']);
  await write('other/log.go', 'package other\n');
  expect(await check(['.', 'other', 'service'], ['leaf'])).toEqual([]);
});

it('follows removed files, newly resolved imports and cycles through package siblings', async () => {
  const { check, write, remove } = await fixture();
  await check(all);
  await remove('leaf/value.go');
  expect(await check(callers, ['other'])).toEqual(['backend/unresolved']);
  await check([], ['.', 'other', 'service']);
  await write('leaf/new.go', leaf);
  expect(await check(chain, ['other'])).toEqual([]);
  await write('leaf/link.go', uses('leaf', 'service'));
  expect(await check(chain, ['other'])).toEqual(['backend/go-cycle']);
  await check([], all);
  await remove('leaf/link.go');
  expect(await check(chain, ['other'])).toEqual([]);
});

it('resolves a changed dot import against declarations in sibling files', async () => {
  const { check, write } = await fixture();
  await write('service/api.go', 'package service\nconst Limit = 1\n');
  await write('service/deps.go', 'package service\nimport . "shop.test/app/leaf"\n');
  expect(await check(all)).toEqual([]);
  await write('leaf/value.go', leaf.replace('Value', 'Limit'));
  expect(await check(chain, ['other'])).toEqual(['backend/ambiguous']);
  await check([], all);
  await write('leaf/value.go', leaf);
  expect(await check(chain, ['other'])).toEqual([]);
});

it('invalidates the full build when tags, rules or module resolution change', async () => {
  const { check, write } = await fixture();
  await write('leaf/extra.go', '//go:build extra\n\npackage leaf\n');
  await check(all);
  await check([], all);
  await write('srijika.go.json', '{"version":1,"tags":["extra"]}');
  await check(all);
  await write('srijika.rules.json', '{"version":1,"maxMeaningfulLines":1}');
  expect(await check(all)).toContain('backend/line-limit');
  await write('go.mod', mod.replace('/app', '/fork'));
  await check(all);
  await check([], all);
});

it('rechecks importers when a second workspace module starts providing the same import', async () => {
  const { check, write, remove } = await fixture();
  await write('go.work', 'go 1.22\nuse .\nuse ./alternate\n');
  await write('alternate/go.mod', 'module shop.test/app/leaf\ngo 1.22\n');
  await check(all);
  await write('alternate/leaf.go', leaf);
  expect(await check(['.', 'alternate', 'service'], ['leaf', 'other'])).toEqual([
    'backend/ambiguous',
  ]);
  await remove('alternate/leaf.go');
  expect(await check(callers, ['leaf', 'other'])).toEqual([]);
});

it('falls back to a complete check when the private snapshot is corrupt', async () => {
  const { cache, check } = await fixture();
  await check(all);
  const files = (await readdir(cache, { recursive: true })).filter((file) =>
    file.endsWith('.json'),
  );
  expect(files).toHaveLength(1);
  await writeFile(join(cache, files[0]!), '{');
  await check(all);
  await check([], all);
});

it('keeps shared cycles visible when only unrelated packages change', async () => {
  const { check, write } = await fixture();
  await write('shared/a/a.go', uses('a', 'shared/b'));
  await write('shared/b/b.go', uses('b', 'shared/a'));
  const shared = ['shared/a', 'shared/b'];
  expect(await check([...all, ...shared])).toContain('backend/shared-cycle');
  await write('leaf/value.go', leaf.replace('1', '3'));
  expect(await check(chain, ['other', ...shared])).toContain('backend/shared-cycle');
  await write('shared/b/b.go', 'package b\n');
  expect(await check(shared, all)).toEqual([]);
});

it('does not overwrite a file that blocks access to the cache directory', async () => {
  const { cache, check } = await fixture();
  const file = join(cache, 'occupied');
  await writeFile(file, 'keep');
  vi.stubEnv('XDG_CACHE_HOME', file);
  await check(all);
  await check(all);
  expect(await readFile(file, 'utf8')).toBe('keep');
});
