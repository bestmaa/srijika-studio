export interface OrdersTarget {
  baseUrl: string;
  editorToken: string;
  readerToken: string;
  username: string;
  password: string;
}

export function externalTarget(env: NodeJS.ProcessEnv): OrdersTarget | undefined {
  const read = (key: string) => {
    const name = 'SRIJIKA_ORDERS_' + key;
    const value = env[name];
    if (!value?.trim()) throw new Error('Set ' + name + ' for the disposable Orders service.');
    return value;
  };
  if (env['SRIJIKA_ORDERS_BASE_URL'] === undefined) return;
  if (read('DISPOSABLE') !== '1') throw new Error('Only run against a disposable Orders service.');
  const raw = read('BASE_URL');
  if (!URL.canParse(raw)) throw new Error('Expected an Orders service origin.');
  const url = new URL(raw);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('Use an HTTPS origin or loopback HTTP origin without credentials or a path.');
  const token = (key: string) => {
    const value = read(key);
    if (!/^[!-~]+$/u.test(value)) throw new Error('Invalid token format for ' + key);
    return value;
  };
  const editorToken = token('EDITOR_TOKEN');
  const readerToken = token('READER_TOKEN');
  if (editorToken === readerToken) throw new Error('Use distinct editor and reader tokens.');
  return {
    baseUrl: url.origin,
    editorToken,
    readerToken,
    username: read('USERNAME'),
    password: read('PASSWORD'),
  };
}
