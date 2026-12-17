import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { localIdentity } from './python-identity.js';

const python = process.env['SRIJIKA_TEST_PYTHON'];
const execute = promisify(execFile);
const script = fileURLToPath(new URL('./python-roles.py', import.meta.url));

it.runIf(python && process.platform !== 'win32')(
  'checks live role changes, departments, graph access and last-owner safety on two hosts',
  async () => {
    const { root, output } = await localIdentity();
    const result = await execute(python!, ['-I', '-S', '-B', script, output, join(root, 'src')], {
      cwd: root,
      timeout: 30000,
    });
    expect(result.stdout.trim()).toBe('ok');
  },
  45000,
);
