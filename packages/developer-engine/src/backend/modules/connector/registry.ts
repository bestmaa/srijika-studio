import {
  inspectRegistryModule,
  downloadRegistryModule,
  type RegistrySelection,
} from '../registry/index.js';
import { trustedOrigin } from '../registry/network.js';
import { verifiedConnection } from './session.js';

export async function readConnectedRegistry(
  root: string,
  connectionId: string,
  selection: Omit<RegistrySelection, 'token' | 'offline'>,
  download?: { sha256: string; output: string },
) {
  const requested = { ...selection };
  const { session, fs } = await verifiedConnection(root);
  if (
    session.connectionId !== connectionId ||
    session.scope !== 'actions' ||
    session.origin !== trustedOrigin(requested.origin)
  )
    throw new Error('Select an authorized device on the same registry origin.');
  const input = { ...requested, offline: false, token: session.token };
  return download
    ? downloadRegistryModule(fs.root, {
        ...input,
        sha256: download.sha256,
        output: download.output,
      })
    : inspectRegistryModule(fs.root, input);
}
