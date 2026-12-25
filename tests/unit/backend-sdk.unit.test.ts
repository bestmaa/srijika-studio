import { execFile } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { it, expect, onTestFinished, vi } from 'vitest';
import { generateSdk, initializeBackend } from '../../packages/developer-engine/src';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { writeBuildFile } from '../fixtures/mixed-build';

async function setup() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'client-snapshot-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await initializeBackend(root, 'sqlite');
  await writeBuildFile(
    root,
    'src/features/orders/operations/cancel/cancel.action.ts',
    'export const actionName = "cancel";\n',
  );
  await writeBuildFile(
    root,
    'src/features/orders/orders.resource.ts',
    `export default {id:'orders',
 fields:{id:{type:'uuid',primary:true},memo:{type:'text',writable:true,filter:true},
    code:{type:'text',required:true},count:{type:'integer'},seen:{type:'timestamp'},staff_code:{type:'text',private:true}},
 operations:{list:{policy:'reader'},read:{policy:'reader'},create:{policy:'editor'},update:{policy:'editor'},delete:{policy:'editor'},cancel:{policy:'editor'}}};`,
  );
  return root;
}

it('generates stable native clients from the same public declarations or a standalone approved export', async () => {
  const root = await setup();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  for (const language of ['go', 'rust', 'python'] as const) {
    const out = await generateSdk(root, { language });
    for (const path of out.files)
      expect(await readFile(join(root, out.directory, path), 'utf8')).not.toContain('staff_code');
    const contract = out.directory + '/contract.json';
    expect(await generateSdk(root, { language, contract })).toEqual(out);
    expect(
      await runSrijikaCli([
        'sdk',
        'generate',
        root,
        '--language',
        language,
        '--contract',
        contract,
        '--json',
      ]),
    ).toBe(0);
    expect(JSON.parse(String(log.mock.lastCall?.[0]))).toEqual(out);
  }
}, 30000);

it('rejects invalid snapshots, escaping paths and noncanonical routes', async () => {
  const root = await setup();
  const out = await generateSdk(root, { language: 'python' });
  const contract = 'approved.json';
  const original = await readFile(join(root, out.directory, 'contract.json'), 'utf8');
  await writeFile(
    join(root, contract),
    original.replaceAll('/api/orders', '//other.example/orders'),
  );
  await expect(generateSdk(root, { language: 'python', contract })).rejects.toThrow(/canonical/);
  await writeFile(join(root, contract), '{}');
  await expect(generateSdk(root, { language: 'go', contract })).rejects.toThrow(/public contract/);
  await expect(
    generateSdk(root, { language: 'go', contract: '../outside.json' }),
  ).rejects.toThrow();
  await expect(generateSdk(root, { language: 'rust', contract, target: 'go' })).rejects.toThrow(
    /Choose/,
  );
});

it.runIf(!!process.env['SRIJIKA_TEST_PYTHON'])(
  'exercises generated Python calls, encoding and errors without third-party packages',
  async () => {
    const root = await setup();
    const out = await generateSdk(root, { language: 'python' });
    const script = `from srijika_client import Client, ApiError
import json
import sys
from types import MappingProxyType
calls = []
def transport(method,url,headers,body):
    calls.append((method,url,body))
    if method=="DELETE": return 204,b""
    if method=="PATCH": return 409,b'{"error":"conflict"}'
    if method=="POST" and url.endswith("/cancel"): return 200,b'{"data":{}}'
    if method=="POST": return 201,b'{"data":{"memo":"posted"}}'
    if "?" in url: return 200,b'{"data":[],"page":{"limit":1,"offset":0,"hasMore":false}}'
    return 200,b'{"data":{"memo":"ok"}}'
api=Client("https://shop.invalid/stock/",transport=transport)
record="2a19cac8-fb9a-42ed-b7aa-58c34e983f44"
try:
    api.orders_read("../outside")
    raise AssertionError()
except ValueError:
    assert not calls
assert api.orders_read(record)["data"]["memo"]=="ok"
assert calls[-1][1]=="https://shop.invalid/stock/api/orders/"+record
for suffix in ("?", "#", "?option=value", "#section"):
    try:
        Client("https://shop.invalid/stock"+suffix, transport=transport)
    except ValueError:
        pass
    else:
        raise AssertionError("accepted base URL ending in " + suffix)
with open(sys.argv[1], encoding="utf-8") as fixture:
    for case in json.load(fixture):
        body=case["body"].encode()
        checked=Client("https://shop.invalid",transport=lambda *args:(200,body))
        try:
            if case["operation"]=="list":
                checked.orders_list()
            else:
                checked.orders_read(record)
        except ValueError:
            assert not case.get("valid"), case["name"]
        else:
            assert case.get("valid"), case["name"]
assert api.orders_list({"filter.memo":"demo note","limit":1})["data"]==[]
assert "filter.memo=demo+note" in calls[-1][1]
assert api.orders_create({"memo":"posted"})["data"]["memo"]=="posted"
assert json.loads(calls[-1][-1])=={"memo":"posted"}
assert api.orders_cancel(record, MappingProxyType({"memo":"cancelled"}))["data"]=={}
assert json.loads(calls[-1][-1])=={"memo":"cancelled"}
assert api.orders_delete(record) is None
try:
    api.orders_update(record,{"memo":"taken"})
    raise AssertionError()
except ApiError as err:
    assert err.status==409
`;
    const fixture = fileURLToPath(
      new URL('../fixtures/backend/sdk-consumer/responses.json', import.meta.url),
    );
    await promisify(execFile)(process.env['SRIJIKA_TEST_PYTHON']!, ['-B', '-c', script, fixture], {
      cwd: join(root, out.directory),
    });
  },
);
