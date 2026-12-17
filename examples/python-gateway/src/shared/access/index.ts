import type { Call } from '@srijika/cli/backend';

export function local(request: Request) {
  return request.headers.get('authorization') === 'Bearer demo' ? 'operator' : null;
}

export function operator(call: Call) {
  return call.actor === 'operator' ? {} : false;
}
