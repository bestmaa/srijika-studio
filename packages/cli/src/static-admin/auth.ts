import { current, service } from './api.js';
import { button, el, field, form, logo, mount, root } from './dom.js';

function page(name: string, caption: string, ...children: HTMLElement[]) {
  document.title = name;
  root.replaceChildren(
    el(
      'main',
      'center',
      el(
        'section',
        'auth stack',
        logo(),
        el('h1', '', name),
        el('p', 'muted', caption),
        ...children,
      ),
    ),
  );
}
export function leave() {
  const error = el('span', 'error');
  const signOut = button(
    'Sign out',
    () => {
      signOut.disabled = true;
      void service('auth/sign-out', {})
        .then(() => {
          root.replaceChildren();
          location.replace(mount);
        })
        .catch(() => {
          signOut.disabled = false;
          error.textContent = 'Sign out failed. Retry.';
        });
    },
    'quiet',
  );
  return el('div', 'exit', signOut, error);
}
export function denied() {
  page('Access denied', 'Ask an owner for access to this workspace.', leave());
}
function recovery(key: string) {
  page(
    'Save your recovery code',
    'Keep this code somewhere safe. You will need it to reset the owner password.',
    el('code', 'backup', key),
    button('Continue to sign in', () => credentials('sign-in'), 'primary'),
  );
}
function credentials(mode: 'sign-in' | 'bootstrap' | 'recover') {
  const first = mode === 'bootstrap',
    login = mode === 'sign-in';
  const password = field(login ? 'Password' : 'New password', 'password', 'password');
  if (login) password.querySelector('input')!.autocomplete = 'current-password';
  const fields = [field('Username', 'username'), password];
  if (first) fields.unshift(field('Installation code', 'setup', 'password'));
  if (mode === 'recover') fields.unshift(field('Recovery code', 'recovery', 'password'));
  const submit = form(
    first ? 'Create owner' : login ? 'Sign in' : 'Reset password',
    fields,
    async (data) => {
      const result = await service<{ recovery?: string }>('auth/' + mode, Object.fromEntries(data));
      if (login) {
        location.reload();
        return;
      }
      if (!result.recovery) throw new Error('Recovery code unavailable. Check the owner account.');
      recovery(result.recovery);
    },
  );
  const alternate = login
    ? [button('Recover owner account', () => credentials('recover'), 'quiet')]
    : first
      ? []
      : [button('Back to sign in', () => credentials('sign-in'), 'quiet')];
  page(
    first ? 'Create your first owner' : login ? 'Sign in' : 'Recover owner account',
    first
      ? 'Enter the code from apps/api/.srijika/owner-setup.txt and choose a password of at least 12 characters.'
      : login
        ? 'Use your workspace account to continue.'
        : 'Enter your saved recovery code and choose a new password.',
    submit,
    ...alternate,
  );
}
export async function identify() {
  const user = await current();
  if (user) return user;
  const state = await service<{ setup: boolean }>('auth/status');
  credentials(state.setup ? 'bootstrap' : 'sign-in');
  return null;
}
export function monitor(id: string) {
  let checking = false;
  const refresh = async () => {
    if (checking || document.hidden) return;
    checking = true;
    try {
      if ((await current())?.id !== id) {
        root.replaceChildren();
        location.reload();
      }
    } catch {
      root.replaceChildren();
      location.reload();
    } finally {
      checking = false;
    }
  };
  document.addEventListener('visibilitychange', () => void refresh());
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });
  window.setInterval(() => void refresh(), 30000);
}
