import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { tools } from '../../developer-engine/test/go-tools.js';
import { runSrijikaCli } from '../src/cli.js';
import { choices, serveNative, type Choice } from './workspace-native.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const exec = promisify(execFile);
async function fileDigests(root: string) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  const pairs = await Promise.all(
    files.map(async ({ parentPath, name }) => {
      const path = join(parentPath, name);
      const digest = createHash('sha256')
        .update(await readFile(path))
        .digest('hex');
      return [relative(root, path), digest] as const;
    }),
  );
  return Object.fromEntries(pairs);
}

async function create(choice: Choice) {
  const { mode, adapter, admin } = choice;
  const work = await realpath(await mkdtemp(join(tmpdir(), 'go-workspace-')));
  onTestFinished(() => rm(work, { recursive: true, force: true }));
  const project = join(work, 'project');
  const api = join(project, 'apps/api');
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const select = ['--target', 'go', '--mode', mode, '--adapter', adapter];
  if (admin) select.push('--apps', 'admin');
  expect(await runSrijikaCli(['backend', 'workspace', 'create', project, ...select])).toBe(0);
  expect(
    await runSrijikaCli(['backend', 'check', api, '--architecture-only', '--target', 'go']),
  ).toBe(0);
  if (mode === 'hybrid' && adapter === 'custom') {
    const copy = join(work, 'replay');
    const config = join(project, 'srijika.backend.json');
    expect(await runSrijikaCli(['backend', 'workspace', 'create', copy, '--config', config])).toBe(
      0,
    );
    const [before, after] = await Promise.all([fileDigests(project), fileDigests(copy)]);
    expect(after).toEqual(before);
  }
  const modules = await readFile(join(project, 'go.work'), 'utf8');
  if (mode === 'architecture-only') {
    expect(modules).not.toMatch(/runtime|generated/u);
    expect(await readdir(api)).not.toContain('srijika.bindings.json');
  } else {
    const runtime = await readdir(join(project, 'runtime'));
    expect(runtime.includes('go-http')).toBe(adapter !== 'none');
    expect(runtime.includes('go-identity')).toBe(admin);
    const manifest = await readFile(join(api, 'srijika.bindings.json'), 'utf8');
    expect(manifest.includes('orders.cancel')).toBe(mode === 'hybrid');
    expect(manifest.includes('/api/tickets/:id')).toBe(mode === 'hybrid');
    expect(manifest).toContain('"authenticate"');
  }
  return { work, project, api };
}

type Project = Awaited<ReturnType<typeof create>>;

// The custom host must keep the application route alongside the managed routes.
const customTest = `package main

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type unused struct{ storage.Database }

func TestCustomRouter(t *testing.T) {
	a, err := application(unused{}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	router, err := a.router(time.Second, health{})
	if err != nil {
		t.Fatal(err)
	}
	for path, code := range map[string]int{"/shop": 204, "/api/orders": 403, "/unknown": 404} {
		out := httptest.NewRecorder()
		router.ServeHTTP(out, httptest.NewRequest("GET", path, nil))
		if out.Code != code {
			t.Fatalf("%s returned %d, expected %d", path, out.Code, code)
		}
	}
}
`;

async function build({ work, project, api }: Project, choice: Choice) {
  const { mode, adapter, admin } = choice;
  const { go, env, format } = tools(project);
  env.GOPROXY = process.env['GOPROXY'] ?? 'https://proxy.golang.org';
  const command = join(api, 'cmd/orders');
  const target = './apps/api/cmd/orders';
  const binary = join(work, process.platform === 'win32' ? 'orders.exe' : 'orders');
  await Promise.all([format(command), format(join(api, 'src'))]);
  if (adapter === 'custom') {
    const file = join(command, 'router.go');
    const source = await readFile(file, 'utf8');
    expect(source).toContain('service.Operations()');
    await writeFile(file, source.replace('/healthz', '/shop'));
    await writeFile(join(command, 'router_test.go'), customTest);
    await go(['test', '-mod=readonly', target]);
  }
  await go(['build', '-mod=readonly', '-o', binary, target]);
  const { stdout } = await exec(binary, ['--help'], {
    cwd: work,
    env: { PATH: '' },
    timeout: 5000,
  });
  if (mode === 'architecture-only') expect(stdout.trim()).toBe('Order 1 (2 items)');
  else {
    expect(stdout).toContain('-direct');
    expect(stdout.includes('-managed')).toBe(admin);
    expect(stdout.includes('-port')).toBe(adapter !== 'none');
  }
  return binary;
}

describe.runIf(process.env['SRIJIKA_TEST_GO'] === '1')('Go workspace selection', () => {
  it.each(choices)(
    'builds $mode with $adapter and admin=$admin',
    async (choice) => {
      const project = await create(choice);
      const binary = await build(project, choice);
      if (bin && choice.mode !== 'architecture-only')
        await serveNative(project, choice, binary, bin, 'go');
    },
    240_000,
  );
});
