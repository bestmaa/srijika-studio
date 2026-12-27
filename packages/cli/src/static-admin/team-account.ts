import type { User } from './api.js';
import { el, field, form, link } from './dom.js';
import { check, picker, type Directory, type Save } from './team-controls.js';

export function addAccount(save: Save) {
  const username = field('Username', 'username');
  const input = username.querySelector('input')!;
  input.maxLength = 64;
  input.pattern = '[A-Za-z][A-Za-z0-9._\\-]*';
  input.title = 'Start with a letter. Use letters, digits, dots, underscores or hyphens.';
  input.autocomplete = 'off';
  const credentials = el('div', 'row', username, field('Initial password', 'password', 'password'));
  return el(
    'section',
    'panel stack',
    el('h2', '', 'Add a member'),
    el(
      'p',
      'muted',
      'Use at least 12 characters for the password. Assign roles after creating the account.',
    ),
    form('Add account', [credentials], async (data) => {
      const name = input.value.toLowerCase();
      await save(
        'auth/create',
        Object.fromEntries(data),
        'Account created. Choose roles to grant access.',
        { username: name },
      );
    }),
  );
}

export function assignments(
  { username, id, active }: User,
  data: Directory,
  save: Save,
  preferred = 'global',
) {
  if (!active) return el('p', 'muted', 'Restore the account to assign roles.');
  if (!data.departments.length)
    return link('Create the global department', '/team-access?tab=departments');
  if (!data.roles.length) return link('Create a role to grant access', '/team-access?tab=roles');
  const names = data.departments.map((d) => d.name);
  const { node, input } = picker(
    'Department',
    names,
    names.includes(preferred) ? preferred : names[0]!,
  );
  const choices = el('div', 'choices');
  const hint = el('p', 'muted');
  function show() {
    const dept = data.departments.find((d) => d.name === input.value)!;
    const assigned = new Set(
      data.memberships
        .filter((m) => m.account === id && m.department === dept.id)
        .map((m) => m.role),
    );
    choices.replaceChildren(
      ...data.roles.map((r) => check('roles', r.name, assigned.has(r.id), r.name)),
    );
    hint.textContent =
      dept.name === 'global'
        ? 'Assign admin and API access here. Clear all roles to revoke this assignment.'
        : 'These roles apply only to this department. Use global for admin and API access.';
  }
  input.onchange = show;
  show();
  return form('Save roles', [node, hint, choices], async (formData) => {
    const roles = formData.getAll('roles');
    if (roles.length > 40) throw new Error('Choose up to 40 roles per department.');
    const department = input.value;
    await save(
      'roles/assign',
      { username, department, roles },
      'Roles saved for ' + username + ' in ' + department + '.',
      { username, department },
    );
  });
}

function privileges({ username, owner, active }: User, save: Save) {
  const changeOwner = form(
    owner ? 'Remove ownership' : 'Make owner',
    [],
    async () => {
      if (
        !window.confirm(
          owner
            ? 'Remove ownership from ' + username + '?'
            : 'Give ' + username + ' full access to all data and team settings?',
        )
      )
        return;
      await save('auth/owner', { username, owner: !owner }, 'Ownership updated.', { username });
    },
    'secondary',
  );
  const changeStatus = form(
    active ? 'Suspend account' : 'Restore account',
    [],
    async () => {
      if (!window.confirm((active ? 'Suspend ' : 'Restore previous access for ') + username + '?'))
        return;
      await save(
        'auth/active',
        { username, active: !active },
        active ? 'Account suspended.' : 'Account restored.',
        { username },
      );
    },
    active ? 'danger' : 'secondary',
  );
  return el('div', 'row', active && changeOwner, changeStatus);
}

export function security(account: User, me: User, save: Save) {
  const { username, owner, id } = account;
  const password = field('New password', 'password', 'password');
  const reset = form(
    'Reset password',
    [password],
    async (data) => {
      if (!window.confirm('Reset the password for ' + username + ' and end all their sessions?'))
        return;
      await save(
        'auth/reset',
        { username, password: data.get('password') },
        'Password reset and sessions ended.',
        { username },
      );
    },
    'secondary',
  );
  return el(
    'section',
    'stack',
    el('h3', '', 'Account security'),
    el(
      'p',
      'muted',
      'Password changes end all sessions.' +
        (owner ? ' A reset also invalidates the owner recovery code.' : ''),
    ),
    reset,
    id === me.id
      ? el('p', 'muted', 'Ask another owner to change your status or ownership.')
      : privileges(account, save),
  );
}
