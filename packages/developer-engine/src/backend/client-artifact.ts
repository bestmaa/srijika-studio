import type { PublicContract, PublicField } from './public-contract.js';

export function clientModule(contract: PublicContract) {
  return [
    'const contract = ' + JSON.stringify(contract) + ';',
    'export function createClient({ baseUrl, headers = {}, fetch: send = globalThis.fetch }) {',
    '  return Object.fromEntries(Object.entries(contract.resources).map(([resource, spec]) => [resource,',
    '    Object.fromEntries(Object.entries(spec.operations).map(([name, operation]) => [name, async (args = {}) => {',
    '      let path = operation.path;',
    "      if (path.includes('/:id')) {",
    "        if (!args.id) throw new TypeError('A record ID is required.');",
    "        path = path.replace('/:id', '/' + encodeURIComponent(args.id));",
    '      }',
    '      const url = new URL(path, baseUrl);',
    '      for (const [key, value] of Object.entries(args.query ?? {})) url.searchParams.set(key, String(value));',
    "      const requestHeaders = new Headers(typeof headers === 'function' ? await headers() : headers);",
    '      const options = { method: operation.method, headers: requestHeaders };',
    "      if (['POST', 'PATCH'].includes(operation.method)) {",
    "        requestHeaders.set('content-type', 'application/json');",
    '        options.body = JSON.stringify(args.input ?? {});',
    '      }',
    '      const response = await send(url, options);',
    '      if (!response.ok) {',
    '        const body = await response.json().catch(() => ({}));',
    "        throw Object.assign(new Error(body.error ?? ('HTTP ' + response.status)), { status: response.status });",
    '      }',
    '      return response.status === 204 ? undefined : response.json();',
    '    }]))',
    '  ]));',
    '}',
    '',
  ].join('\n');
}

function fieldType(f: PublicField) {
  return (
    (f.type === 'integer' ? 'number' : f.type === 'boolean' ? 'boolean' : 'string') +
    (f.nullable ? ' | null' : '')
  );
}
export function clientDeclarations(contract: PublicContract) {
  const lines = ['export interface Client {'];
  for (const [id, r] of Object.entries(contract.resources)) {
    lines.push('  ' + JSON.stringify(id) + ': {');
    const fields = Object.entries(r.fields);
    const type = (input: boolean) =>
      '{ ' +
      fields
        .filter(([, f]) => !input || f.writable)
        .map(([k, f]) => JSON.stringify(k) + '?: ' + fieldType(f))
        .join('; ') +
      ' }';
    for (const [name, op] of Object.entries(r.operations)) {
      const args: string[] = [];
      if (op.path.includes('/:id')) args.push('id: string');
      if (op.method === 'POST' || op.method === 'PATCH')
        args.push(
          'input: ' +
            (['create', 'update'].includes(name) ? type(true) : 'Record<string, unknown>'),
        );
      if (name === 'list') {
        const query = ['limit?: number', 'offset?: number'];
        const sort = fields
          .filter(([, f]) => f.sort)
          .flatMap(([k]) => [k, '-' + k])
          .map((k) => JSON.stringify(k));
        if (sort.length) query.push('sort?: ' + sort.join(' | '));
        for (const [k, f] of fields.filter(([, f]) => f.filter))
          query.push(JSON.stringify('filter.' + k) + '?: ' + fieldType({ ...f, nullable: false }));
        args.push('query?: { ' + query.join('; ') + ' }');
      }
      const output =
        name === 'delete'
          ? 'void'
          : name === 'list'
            ? '{ data: Array<' +
              type(false) +
              '>; page: { limit: number; offset: number; hasMore: boolean } }'
            : '{ data: ' + type(false) + ' }';
      lines.push(
        '    ' +
          JSON.stringify(name) +
          '(args' +
          (name === 'list' ? '?' : '') +
          ': { ' +
          args.join('; ') +
          ' }): Promise<' +
          output +
          '>;',
      );
    }
    lines.push('  };');
  }
  lines.push(
    '}',
    'export function createClient(options: { baseUrl: string; headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>); fetch?: typeof fetch }): Client;',
    '',
  );
  return lines.join('\n');
}
