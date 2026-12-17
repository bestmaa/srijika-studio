import type { User } from './api.js';
import { el, form, search } from './dom.js';
import {
  check,
  nameField,
  picker,
  type Directory,
  type Entry,
  type Save,
} from './team-controls.js';

function routes(data: Directory, grants: Set<string>) {
  const choices = data.routes.map((r) =>
    check(
      'permissions',
      r.code,
      grants.has(r.code),
      el('span', 'badge', r.method),
      ' ',
      el('code', '', r.path),
    ),
  );
  const empty = el(
    'p',
    'muted',
    choices.length ? 'No matching routes.' : 'No API routes available.',
  );
  const filter = search('Filter by method or URL', (query) => {
    for (const node of choices) node.hidden = !node.textContent?.toLowerCase().includes(query);
    empty.hidden = choices.some((c) => !c.hidden);
  });
  filter.onkeydown = (e) => {
    if (e.key === 'Enter') e.preventDefault();
  };
  empty.hidden = choices.length > 0;
  return el(
    'section',
    'stack',
    el('h2', '', 'API permissions'),
    el(
      'p',
      'muted',
      'Select allowed methods and URLs. Application policies may further limit access.',
    ),
    filter,
    el('div', 'choices', ...choices, empty),
  );
}

function grantsFor(data: Directory, role?: Entry) {
  const allowed = new Set(data.grants.filter((g) => g.role === role?.id).map((g) => g.code));
  const panel = el('div', 'choices');
  const other = el('div', 'choices');
  const api = new Set(data.routes.map((r) => r.code));
  for (const code of data.permissions) {
    if (api.has(code)) continue;
    const label =
      code === 'admin.access'
        ? 'Open admin panel'
        : code === 'admin.graph'
          ? 'View Connections'
          : undefined;
    (label ? panel : other).append(check('permissions', code, allowed.has(code), label ?? code));
  }
  const controls = [
    el('h2', '', 'Admin panel'),
    el(
      'p',
      'muted',
      'Assign this role in global for admin and API access. Only owners can manage the team.',
    ),
    panel,
    routes(data, allowed),
  ];
  if (other.childElementCount)
    controls.push(el('details', '', el('summary', '', 'Module permissions'), other));
  return controls;
}

function enteredName(fields: FormData) {
  const value = fields.get('name');
  return typeof value === 'string' ? value.trim() : '';
}

function editor(data: Directory, save: Save, role?: Entry) {
  const controls = grantsFor(data, role);
  if (!role) controls.unshift(nameField('Role name'));
  return form(role ? 'Save permissions' : 'Create role', controls, async (fields) => {
    const name = role?.name ?? enteredName(fields);
    if (!name) throw new Error('Enter a role name.');
    if (!role && data.roles.some((r) => r.name === name))
      throw new Error('Select the existing role to edit its permissions.');
    const permissions = fields.getAll('permissions');
    if (permissions.includes('admin.graph') && !permissions.includes('admin.access')) {
      throw new Error('Allow admin access before enabling Connections.');
    }
    if (role && !window.confirm('Update permissions for everyone assigned to ' + name + '?'))
      return;
    await save(
      'roles/role',
      { name, permissions },
      role ? 'Permissions saved.' : 'Role created. Assign it in Members.',
      { role: name },
    );
  });
}

export function roles(data: Directory, save: Save, selected?: string) {
  const { input, node } = picker('Role', ['', ...data.roles.map((r) => r.name)], selected ?? '');
  const panel = el('section', 'panel stack');
  function show() {
    panel.replaceChildren(
      editor(
        data,
        save,
        data.roles.find((r) => r.name === input.value),
      ),
    );
  }
  input.onchange = show;
  show();
  return el('div', 'stack', node, panel);
}

export function departments(accounts: User[], data: Directory, save: Save) {
  const users = new Map(accounts.map((a) => [a.id, a.username]));
  const members = new Map(data.departments.map((d) => [d.id, new Set<string>()]));
  for (const row of data.memberships) {
    const name = users.get(row.account);
    if (name) members.get(row.department)?.add(name);
  }
  const cards = data.departments.map((d) =>
    el(
      'section',
      'card stack',
      el('h3', '', d.name),
      el('p', 'muted', Array.from(members.get(d.id)!).join(', ') || 'No members assigned'),
    ),
  );
  const create = form('Create department', [nameField('Department name')], async (fields) => {
    const name = enteredName(fields);
    if (!name) throw new Error('Enter a department name.');
    await save('roles/department', { name }, 'Department created. Assign roles in Members.');
  });
  return el(
    'div',
    'stack',
    el(
      'section',
      'panel stack',
      el('h2', '', 'Departments'),
      el(
        'p',
        'muted',
        'Use global for admin and API access. Give department-specific roles in Members.',
      ),
      create,
    ),
    el('div', 'team-grid', ...cards),
  );
}
