import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

const declarations = [
  {
    target: 'rust',
    ext: 'rs',
    fn: 'pub async fn NAME() {}',
    fake: '/* nested /* block */\npub fn revoke() {}\n*/\nconst S: &str = r#"\nfn revoke() {}\n"#;',
  },
  {
    target: 'go',
    ext: 'go',
    fn: 'func NAME() {}',
    fake: '/*\nfunc revoke() {}\n*/\nvar s = \x60\nfunc revoke() {}\n\x60',
  },
  {
    target: 'python',
    ext: 'py',
    fn: 'async def NAME(): pass',
    fake: '"""\ndef revoke(): pass\n"""\nclass Example:\n    def revoke(): pass',
  },
] as const;
const resource =
  "export default { id: 'orders', fields: { id: { type: 'uuid', primary: true } }, operations: { list: { policy: 'staff' }, cancel: { policy: 'staff' } } } as const;";
const run = (...args: string[]) => runSrijikaCli(['backend', ...args]);

async function project({ target, ext, fn }: (typeof declarations)[number]) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'cli-binding-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  async function put(file: string, text: string) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  const action = 'src/features/orders/operations/cancel/handler.' + ext;
  const access = 'src/shared/auth/index.' + ext;
  const registration = {
    actions: { 'orders.cancel': { file: action, symbol: 'revoke' } },
    providers: { authenticate: { file: access, symbol: 'identity' } },
    policies: { staff: { file: access, symbol: 'employee' } },
  };
  const manifest = {
    version: 1,
    targets: { [target]: registration },
    routes: [{ access: 'external', path: '/hooks/other', method: 'POST', owner: 'orders' }],
  };
  const save = () => put('srijika.bindings.json', JSON.stringify(manifest));
  await put('src/features/orders/orders.resource.ts', resource);
  await put('srijika.server.ts', "throw new Error('Do not execute');");
  await put(action, fn.replace('NAME', 'revoke'));
  await put(access, fn.replace('NAME', 'employee') + '\n' + fn.replace('NAME', 'identity'));
  await save();
  return { root, action, put, manifest, registration, save };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it('emits one portable IR and separate binding metadata across targets', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const reports = new Set<string>();
  for (const template of declarations) {
    const { target } = template;
    const { root, registration } = await project(template);
    const args = [root, '--target', target];
    expect(await run('bindings', ...args, '--json')).toBe(0);
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
      target,
      registration,
      routes: [
        { access: 'managed', operation: 'orders.list' },
        {
          access: 'managed',
          operation: 'orders.cancel',
          policy: 'staff',
          owner: 'src/features/orders/operations/cancel',
        },
        { access: 'external', path: '/hooks/other' },
      ],
    });
    expect(await run('bindings', ...args)).toBe(0);
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/\/hooks\/other.*outside managed enforcement/),
    );
    expect(await run('ir', ...args)).toBe(0);
    const ir = String(log.mock.calls.at(-1)?.[0]);
    expect(ir).toContain('orders.cancel');
    expect(ir).not.toMatch(/revoke|employee|handler\.|\/hooks\/other/);
    reports.add(ir);
  }
  expect(reports.size).toBe(1);
});

it.each(declarations)(
  'rejects comments, literals and misplaced $target implementations',
  async (template) => {
    const { root, action, put, registration, save } = await project(template);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const args = ['bindings', root, '--target', template.target, '--json'];
    await put(action, template.fake);
    expect(await run(...args)).toBe(1);
    expect(log).toHaveBeenLastCalledWith(
      expect.stringContaining('Missing implementation symbol revoke'),
    );
    registration.actions['orders.cancel'].file = action.replace('/orders/', '/other/');
    await save();
    expect(await run(...args)).toBe(1);
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('outside the owner'));
  },
);

it('reports missing required access checks, invalid versions and unknown CLI modes', async () => {
  const { root, manifest, registration, save } = await project(declarations[0]);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const check = () => run('bindings', root, '--target', 'rust');
  Reflect.deleteProperty(registration.policies, 'staff');
  await save();
  expect(await check()).toBe(1);
  expect(error).toHaveBeenLastCalledWith(expect.stringContaining('policies.staff'));
  manifest.version = 2;
  await save();
  expect(await check()).toBe(1);
  expect(error).toHaveBeenLastCalledWith(
    expect.stringContaining('Unsupported backend bindings version'),
  );
  await expect(run('bindings', root, '--target', 'other')).rejects.toThrow(/Choose/);
  await expect(run('bindings', 'a', 'b')).rejects.toThrow(/one API/);
  await expect(run('ir', '--schema', '--target', 'rust')).rejects.toThrow(/--schema/);
});
