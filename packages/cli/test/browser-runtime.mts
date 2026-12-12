// Linux browser smoke tests use fresh projects and the public CLI entry point.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';

const cli = process.argv[2] ?? fileURLToPath(new URL('../dist/cli.mjs', import.meta.url));
const root = await mkdtemp(join(tmpdir(), 'srijika-browsers-'));
function run(...args: string[]) {
  return execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 60000 });
}
const mime: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
};
const server = createServer((request, response) => {
  const url = request.url ?? '/';
  if (url === '/api/items') {
    response.writeHead(200, { 'Content-Type': mime['.json']! }).end('{"data":[{"name":"Mint"}]}');
    return;
  }
  if (!/^\/apps\/[a-z]+\/(?:public|dist)\/[a-zA-Z0-9_./-]*$/.test(url) || url.includes('..')) {
    response.writeHead(404).end();
    return;
  }
  const file = join(root, url.slice('/apps/'.length), url.endsWith('/') ? 'index.html' : '');
  void readFile(file)
    .then((data) => {
      response
        .writeHead(200, {
          'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
          'Cache-Control': 'no-store',
        })
        .end(data);
    })
    .catch(() => response.writeHead(404).end());
});

async function checkWatch(project: string) {
  const child = spawn(process.execPath, [cli, 'check', project, '--watch', '--json'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout });
  const path = join(project, 'public/src/features/lantern/draft.js');
  const timeout = setTimeout(() => child.kill('SIGKILL'), 30000);
  let state = 0;
  try {
    for await (const line of lines) {
      const { architecture } = JSON.parse(line) as {
        architecture: { diagnostics: { file: string; line: number; owner: string }[] };
      };
      if (!state) {
        assert.deepEqual(architecture.diagnostics, []);
        state = 1;
        await writeFile(path, '// line\n'.repeat(29));
      } else if (
        state === 1 &&
        architecture.diagnostics.some((d) => d.line === 29 && d.owner === 'features/lantern')
      ) {
        state = 2;
        await rm(path);
      } else if (state === 2 && !architecture.diagnostics.length) return;
    }
    throw new Error('Browser watch stopped before publishing the edited and restored snapshots.');
  } finally {
    clearTimeout(timeout);
    lines.close();
    child.kill();
  }
}

async function vanilla(page: Page, source: boolean) {
  const button = page.getByRole('button');
  await button.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Enter');
  assert.equal(await button.innerText(), 'Start over');
  await button.click();
  assert.equal(await page.locator('output').innerText(), '·');
  if (!source) return;
  const items = await page.evaluate(async () => {
    const moduleURL = new URL('./src/shared/items/list.js', location.href).href;
    const { listItems } = (await import(moduleURL)) as {
      listItems: (path: string, signal: AbortSignal) => Promise<unknown[]>;
    };
    const controller = new AbortController();
    const results = await listItems('/api/items', controller.signal);
    const error = async (path: string) =>
      listItems(path, controller.signal).catch((e: unknown) =>
        e instanceof Error ? e.message : '',
      );
    const missing = await error('/missing');
    const invalid = await error('./invalid.json');
    controller.abort();
    const aborted = await listItems('/api/items', controller.signal).catch((e: unknown) =>
      e instanceof Error ? e.name : '',
    );
    return { results, missing, invalid, aborted };
  });
  assert.deepEqual(items, {
    results: [{ name: 'Mint' }],
    missing: 'Items unavailable: HTTP 404',
    invalid: 'Expected a list response.',
    aborted: 'AbortError',
  });
}

async function scene(page: Page, source: boolean) {
  const canvas = page.locator('#stage canvas');
  await canvas.waitFor();
  assert((await canvas.screenshot()).length > 3000, 'Expected visible geometry.');
  const rotate = page.getByRole('button', { name: 'Rotate' });
  assert(await rotate.isVisible(), 'Reduced motion starts paused.');
  await rotate.click();
  await page.getByRole('button', { name: 'Pause' }).click();
  const controls = page.locator('#orbit');
  const loaded = () =>
    page.evaluate(() =>
      performance.getEntriesByType('resource').some((x) => x.name.includes('OrbitControls')),
    );
  assert.equal(await loaded(), false);
  await controls.click();
  await page.getByRole('button', { name: 'Disable orbit' }).waitFor();
  assert(await loaded());
  const box = await canvas.boundingBox();
  assert(box);
  const before = await canvas.screenshot();
  await page.mouse.move(box.x + 100, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 220, box.y + 80, { steps: 4 });
  await page.mouse.up();
  assert(!before.equals(await canvas.screenshot()));
  await controls.click();
  await page.setViewportSize({ width: 960, height: 900 });
  await page.waitForFunction(() => {
    const element = document.querySelector('canvas');
    return element && element.clientWidth > 400 && element.width === element.clientWidth * 2;
  });
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  assert.equal(await canvas.count(), 0);
  if (source) {
    assert(
      await page.evaluate(async () => {
        const url = new URL('./src/features/sculpture/view.js', location.href).href;
        const { mount } = (await import(url)) as { mount: (host: Element) => () => void };
        const host = document.querySelector('#stage')!;
        for (let i = 0; i < 3; i++) {
          const stop = mount(host);
          if (host.querySelectorAll('canvas').length !== 1) return false;
          stop();
          if (host.querySelector('canvas') || document.querySelector('button')?.onclick)
            return false;
        }
        return true;
      }),
    );
  }
  await page.addInitScript(() =>
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null }),
  );
  await page.reload();
  await page.getByText('This scene needs a WebGL 2 browser.').waitFor();
  assert.equal(await page.getByRole('button').count(), 0);
}

async function play(page: Page, source: boolean) {
  const menu = page.locator('#level');
  const status = page.locator('#status');
  const ready = () => menu.locator('option[value="harbor"]').waitFor({ state: 'attached' });
  await page.locator('canvas').waitFor();
  await ready();
  assert.equal(await menu.inputValue(), 'harbor');
  await page.keyboard.press('ArrowUp');
  await page.locator('#restart').click();
  assert.match(await status.innerText(), /Moves 0/);
  const key = { U: 'Up', R: 'Right', D: 'Down' } as const;
  for (const moves of ['URRRRD', 'DDUURRRRDD', 'DDRRRRUUDD']) {
    for (const move of moves) {
      const direction = key[move as keyof typeof key];
      if (source) await page.keyboard.press('Arrow' + direction);
      else await page.getByRole('button', { name: direction, exact: true }).tap();
    }
  }
  assert.equal(await status.innerText(), 'Trail complete!');
  assert.equal(await menu.inputValue(), 'twilight');
  await page.reload();
  await ready();
  assert.equal(await page.locator('option:enabled').count(), 3);
  await menu.selectOption('summit');
  assert.equal(await menu.inputValue(), 'summit');
  await page.evaluate(() =>
    localStorage.setItem('trail:' + location.pathname, JSON.stringify(['prior-summit', 'unknown'])),
  );
  await page.reload();
  await ready();
  assert.deepEqual(await page.locator('option:enabled').allTextContents(), ['harbor', 'summit']);
  await page.route('**/assets/harbor.json', (route) => route.abort());
  await page.reload();
  await page.getByText(/Check level assets/).waitFor();
  assert(await menu.isDisabled());
}

async function addLevel(project: string) {
  const file = join(project, 'public/levels.json');
  const raw = await readFile(file, 'utf8');
  const levels = JSON.parse(raw) as { id: string; legacyIds?: string[] }[];
  levels[1]!.legacyIds = ['prior-summit'];
  await writeFile(file, JSON.stringify(levels));
  const args = ['add', 'level', 'twilight', '--project', project, '--json'];
  const preview = JSON.parse(run(...args, '--dry-run')) as { affectedLevels: string[] };
  assert.deepEqual(preview.affectedLevels, ['summit', 'twilight']);
  assert.equal(await readFile(file, 'utf8'), JSON.stringify(levels));
  run(...args);
  execFileSync(process.execPath, ['--test', 'tests/harbor.test.mjs'], {
    cwd: project,
    timeout: 30000,
  });
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const files = [
      ...performance.getEntriesByType('navigation'),
      ...performance.getEntriesByType('resource'),
    ].filter((entry) => !entry.name.endsWith('favicon.ico')) as PerformanceResourceTiming[];
    return {
      requests: files.length,
      bytes: files.reduce((n, e) => n + e.encodedBodySize, 0),
      transfer: files.reduce((n, e) => n + e.transferSize, 0),
    };
  });
}

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  for (const name of ['vanilla', 'three', 'phaser']) {
    const project = join(root, name);
    run('create', project, '--template', name, '--bundle');
    run('check', project, '--code');
    const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const dependencies = Object.keys(pkg.dependencies ?? {}).length;
    assert.equal(dependencies, name === 'vanilla' ? 0 : 1);
    if (name === 'vanilla') {
      await checkWatch(project);
      await writeFile(join(project, 'public/invalid.json'), '{}');
    }
    if (name === 'phaser') await addLevel(project);
    for (const folder of ['public', 'dist']) {
      if (folder === 'dist' || name !== 'vanilla') {
        if (folder === 'public' || name === 'vanilla')
          execFileSync('npm', ['install', '--ignore-scripts', '--no-fund', '--no-audit'], {
            cwd: project,
            timeout: 120000,
          });
        execFileSync('npm', ['run', folder === 'dist' ? 'build' : 'vendor'], {
          cwd: project,
          timeout: 60000,
        });
        run('check', project);
      }
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        reducedMotion: 'reduce',
        hasTouch: true,
        deviceScaleFactor: name === 'three' ? 3 : 1,
      });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('request', (req) => {
        if (!req.url().startsWith(origin + '/')) errors.push(req.url());
      });
      await page.goto(origin + '/apps/' + name + '/' + folder + '/');
      await page.waitForLoadState('networkidle');
      const sizes = await measure(page);
      console.log(JSON.stringify({ name, folder, dependencies, ...sizes }));
      assert(sizes.bytes > 0 && sizes.transfer >= sizes.bytes);
      if (name === 'vanilla') {
        assert(sizes.bytes < 8000);
        await vanilla(page, folder === 'public');
      }
      if (name === 'three') await scene(page, folder === 'public');
      if (name === 'phaser') await play(page, folder === 'public');
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
  await rm(root, { recursive: true, force: true });
}
