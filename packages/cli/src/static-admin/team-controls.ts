import { el, field } from './dom.js';

export interface Entry {
  id: string;
  name: string;
}
export interface Directory {
  departments: Entry[];
  roles: Entry[];
  memberships: { account: string; role: string; department: string }[];
  grants: { role: string; code: string }[];
  permissions: string[];
  routes: { method: string; path: string; code: string }[];
}

export interface Selection {
  username?: string;
  role?: string;
  department?: string;
}

export type Save = (
  action: string,
  body: object,
  notice: string,
  selected?: Selection,
) => Promise<void>;

export function nameField(label: string) {
  const node = field(label, 'name');
  node.querySelector('input')!.maxLength = 128;
  return node;
}

export function picker(label: string, options: string[], selected: string) {
  const input = el('select');
  for (const value of options) {
    const option = el('option', '', value || 'Create new role');
    option.value = value;
    input.append(option);
  }
  input.value = selected;
  return { input, node: el('label', 'field', label, input) };
}

export function check(name: string, value: string, checked: boolean, ...label: (Node | string)[]) {
  const input = el('input');
  input.type = 'checkbox';
  input.name = name;
  input.value = value;
  input.checked = checked;
  return el('label', 'choice', input, ...label);
}
