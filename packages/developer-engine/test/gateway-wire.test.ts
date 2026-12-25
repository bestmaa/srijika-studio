import { execFile } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { gatewayResponse } from '../src/backend/gateway-response.js';
import { pythonGatewayFiles } from '../src/backend/python-gateway.js';
import type { GatewayContract } from '../src/backend/gateway-contract.js';

const file = fileURLToPath(
  new URL('../../../tests/fixtures/backend/gateway-responses.json', import.meta.url),
);
const contract: GatewayContract = {
  mode: 'http',
  operations: ['orders.quote'],
  input: { grams: 'integer' },
  output: { cents: 'integer' },
  timeoutMs: 2000,
  concurrency: 1,
};

it('checks original gateway tokens before accepting decoded integer fields', async () => {
  const cases = JSON.parse(await readFile(file, 'utf8')) as { body: string; cents?: number }[];
  for (const { body, cents } of cases) {
    const read = () => gatewayResponse(body, 'ticket', contract);
    if (cents === undefined) expect(read, body).toThrow();
    else expect(read(), body).toEqual({ cents });
  }
  const output = { name: '1.0000000000000001: "cents":9007199254740990.5', enabled: true };
  const body = JSON.stringify({ version: 1, id: 'ticket', output });
  expect(
    gatewayResponse(body, 'ticket', { ...contract, output: { name: 'text', enabled: 'boolean' } }),
  ).toEqual(output);
});

const python = process.env['SRIJIKA_TEST_PYTHON'];
it.runIf(!!python)('checks the same response corpus in the generated Python decoder', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gateway-wire-')));
  try {
    const script = join(root, 'wire.py');
    await writeFile(
      script,
      pythonGatewayFiles['_gateway_protocol.py']! +
        `
rule = Contract("http", {"grams":"integer"}, {"cents":"integer"}, frozenset(), 2, 1)
for case in json.loads(Path(sys.argv[1]).read_text()):
    try:
        output = receive(case["body"].encode(), "ticket", rule)
    except ValueError:
        assert "cents" not in case, case
    else:
        assert output == {"cents": case["cents"]}, case
`,
    );
    await promisify(execFile)(python!, ['-I', '-S', '-B', script, file]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
