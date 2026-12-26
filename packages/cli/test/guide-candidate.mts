import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installCandidate } from './guide-install.mts';
import { verifyManaged } from './guide-managed.mts';
import { verifyModules } from './guide-modules.mts';

import { verifyExtension } from './guide-extension.mts';
import { verifyAdapter } from './guide-adapter.mts';
import { verifyNative } from './guide-native.mts';
import { verifyPython } from './guide-python.mts';
import { verifyPythonPaths } from './guide-python-paths.mts';
import { verifyUpgrade } from './guide-upgrade.mts';

const work = await realpath(await mkdtemp(join(tmpdir(), 'sj-candidate-')));
try {
  const cli = await installCandidate(work);
  await verifyModules(cli, join(work, 'modules'));
  await verifyManaged(cli, join(work, 'managed'));
  await verifyAdapter(cli, join(work, 'adapter'));
  await verifyExtension(work);
  await verifyUpgrade(cli, join(work, 'upgrade'));
  await verifyPython(cli, join(work, 'python'));
  if (process.env['SRIJIKA_TEST_PYTHON_GUIDES'] === '1')
    await verifyPythonPaths(cli, join(work, 'python-paths'));
  await verifyNative(cli, join(work, 'native'));
  console.log('Verified Go and Rust hybrid hosts, generated sources and custom actions.');
} finally {
  await rm(work, { recursive: true, force: true });
}
