import type { Server } from 'node:http';

export function listen(server: Server, host: string, port: number, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const aborted = () => reject(new DOMException('Listener closed.', 'AbortError'));
    if (signal.aborted) return aborted();
    server.once('close', aborted);
    server.once('error', reject);
    server.listen({ port, host, signal }, () => {
      server.off('error', reject);
      server.off('close', aborted);
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('No TCP listener.'));
      const authority = host.includes(':') ? '[' + host + ']' : host;
      resolve(new URL('http://' + authority + ':' + address.port).origin);
    });
  });
}

export function shutdown(server: Server) {
  return new Promise<void>((resolve) => {
    const deadline = setTimeout(() => server.closeAllConnections(), 2000);
    server.close(() => {
      clearTimeout(deadline);
      resolve();
    });
  });
}
