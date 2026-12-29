import { randomBytes } from 'node:crypto';
import { watch, type FSWatcher } from 'node:fs';
import { mkdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { dirname } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { cacheDirectory } from './impact-cache-storage.js';
import { reserveSummaries } from './impact-lease.js';
import { liveReader, readLocalCompact } from './live-query.js';
import { validateLiveQuery, type LiveQuery } from './live-input.js';
import {
  channelKey,
  readFrame,
  recordName,
  requestLive,
  socketName,
  unavailable,
} from './live-wire.js';

export type { LiveQuery } from './live-input.js';
export type { LiveReply } from './live-query.js';

export async function readLiveContext(
  start: string,
  query: LiveQuery,
  options: { required?: boolean } = {},
) {
  validateLiveQuery(query);
  const { root } = await SrijikaProjectFileSystem.open(start);
  try {
    const page = await requestLive(root, query);
    if (!page) throw new Error('Missing inspection response.');
    return page;
  } catch (error) {
    if (!unavailable(error)) throw error;
    if (options.required)
      throw new Error('No live session for the selected project.', { cause: error });
    try {
      return await readLocalCompact(root, query);
    } catch (failure) {
      throw new Error(safeMessage(failure), { cause: failure });
    }
  }
}

export async function stopLiveInspection(start: string) {
  const { root } = await SrijikaProjectFileSystem.open(start);
  await requestLive(root, 'stop');
}

async function warmOnSave(root: string, files: string[], warm: () => void) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const paths = new Set([root]);
  for (const file of files) {
    if (paths.size >= 64) break;
    try {
      const directory = dirname(fs.resolve(file));
      if (paths.has(directory)) continue;
      await fs.inspectDirectory(directory);
      paths.add(directory);
    } catch {
      continue;
    }
  }
  let timer: NodeJS.Timeout | undefined;
  const watchers: FSWatcher[] = [];
  for (const path of paths) {
    try {
      const watcher = watch(path, { persistent: false }, (_event, file) => {
        if (file && !/\.(?:[mc]?[jt]sx?|json|go|py|rs)$/i.test(file)) return;
        clearTimeout(timer);
        timer = setTimeout(warm, 200);
        timer.unref();
      });
      watcher.on('error', () => watcher.close());
      watchers.push(watcher);
    } catch {
      /* Request-time sampling also works without file notifications. */
    }
  }
  return () => {
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  };
}

function safeMessage(error: unknown) {
  if (
    error instanceof Error &&
    /^(Stale |Increase --tokens|Expected an exact|Invalid live query|Choose a single|Project marker changed)/.test(
      error.message,
    )
  )
    return error.message.slice(0, 320);
  return 'Live query failed. Check the project, selector and disclosure settings.';
}

export async function startLiveInspection(start: string) {
  const { root } = await SrijikaProjectFileSystem.open(start);
  const { fs } = await cacheDirectory(true);
  const key = randomBytes(32).toString('hex');
  const socket = socketName(key);
  const directory = dirname(socket);
  const unix = process.platform !== 'win32';
  const name = fs.resolve(recordName(root));
  const tmp = fs.resolve('starting-' + key);
  const lease = await reserveSummaries(channelKey(root), 0);
  if (!lease) throw new Error('A live session is already running for this project.');
  const clients = new Set<Socket>();
  let stopWatching: (() => void) | undefined;
  let reader: Awaited<ReturnType<typeof liveReader>> | undefined;
  let ready = false,
    created = false;
  let finished!: () => void;
  const stopped = new Promise<void>((resolve) => {
    finished = resolve;
  });
  let closing: Promise<void> | undefined;
  const server = createServer((connection) => {
    clients.add(connection);
    connection.once('close', () => clients.delete(connection));
    connection.on('error', () => connection.destroy());
    void handle(connection).catch(() => connection.destroy());
  });
  server.maxConnections = 32;
  async function handle(client: Socket) {
    const frame = (await readFrame(client, 8192)) as { key: unknown; query: unknown };
    if (!reader || frame?.key !== key || closing || !ready) {
      client.destroy();
      return;
    }
    if (frame.query === 'stop') {
      closing = close(client);
      await closing;
      return;
    }
    try {
      validateLiveQuery(frame.query);
      const page = await reader.read(frame.query);
      const text = JSON.stringify({ page });
      if (Buffer.byteLength(text) > 98 * 1024) throw new Error('Response too large.');
      client.end(text + '\n', () => client.destroy());
    } catch (error) {
      client.end(JSON.stringify({ error: safeMessage(error) }) + '\n', () => client.destroy());
    }
  }
  async function close(acknowledge?: Socket) {
    stopWatching?.();
    reader?.stop();
    for (const client of clients) if (client !== acknowledge) client.destroy();
    const drained = server.listening
      ? new Promise<void>((resolve) => server.close(() => resolve()))
      : undefined;
    if (ready && (await lease?.held())) await unlink(name).catch(() => undefined);
    if (created) await rmdir(directory).catch(() => undefined);
    await unlink(tmp).catch(() => undefined);
    await lease?.release();
    acknowledge?.end(JSON.stringify({ stopped: true }) + '\n', () => acknowledge.destroy());
    await drained;
    finished();
  }
  function stop() {
    return (closing ??= close());
  }
  try {
    reader = await liveReader(root);
    if (unix) {
      if (Buffer.byteLength(socket) > 102) throw new Error('Choose a shorter temporary directory.');
      await mkdir(directory, { mode: 0o700 });
      created = true;
    }
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socket, () => {
        server.off('error', reject);
        resolve();
      });
    });
    server.on('error', () => void stop());
    if (!(await lease.held())) throw new Error('Live session claim expired.');
    stopWatching = await warmOnSave(root, reader.watched, () => reader?.warm());
    await writeFile(tmp, key, { flag: 'wx', mode: 0o600 });
    await rename(tmp, name);
    ready = true;
    return { stop, stopped, samples: reader.samples };
  } catch (error) {
    await stop();
    throw error;
  }
}
