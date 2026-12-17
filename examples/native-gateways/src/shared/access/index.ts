import type { Call } from '@srijika/cli/backend';

export function local(request: Request) {
  const value = process.env['QUOTE_TOKEN'];
  return value && request.headers.get('authorization') === 'Bearer ' + value ? 'operator' : null;
}
export function operator(call: Call) {
  return call.actor === 'operator' ? {} : false;
}
