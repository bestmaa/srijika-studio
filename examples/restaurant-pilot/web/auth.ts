import { element } from './view.js';

export async function account(action: string, body?: object) {
  const response = await fetch('/api/_modules/auth/' + action, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    ...(body && {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
  });
  if (action === 'me' && [401, 403].includes(response.status)) return false;
  if (!response.ok) throw Object.assign(new Error('Sign in failed.'), { status: response.status });
  return true;
}

export function session(station: string) {
  element('session').hidden = !station;
  element('station').textContent = station;
  element('login').hidden = !!station;
  element('desk').hidden = !station;
  element('tickets').replaceChildren();
}
window.onpageshow = (event) => {
  if (event.persisted) location.reload();
};
