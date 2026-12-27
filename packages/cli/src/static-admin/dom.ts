import { srijikaMark } from '../../../developer-engine/src/brand.js';

export const root = document.querySelector<HTMLElement>('#app')!;
export const mount = root.dataset['mount']!;
type Child = Node | string | false | undefined;
export function el<K extends keyof HTMLElementTagNameMap>(name: K, cls = '', ...items: Child[]) {
  const node = document.createElement(name);
  if (cls) node.className = cls;
  for (const item of items) if (item !== false && item !== undefined) node.append(item);
  return node;
}
export function title(value: string) {
  if (value === 'id') return 'ID';
  return value.replaceAll(/[_-]+/gu, ' ').replace(/\b[a-z]/gu, (c) => c.toUpperCase());
}
export function link(label: string, url: string, cls = '') {
  const a = el('a', cls, label);
  a.href = mount + url;
  a.dataset['workspace'] = '';
  return a;
}
export function button(label: string, action: () => void, cls = 'secondary') {
  const b = el('button', cls, label);
  b.type = 'button';
  b.onclick = action;
  return b;
}
export function field(label: string, name: string, type = 'text', initial = '', required = true) {
  const input = el('input');
  input.type = type;
  input.name = name;
  input.value = initial;
  input.required = required;
  input.setAttribute('aria-label', label);
  if (type === 'password') input.autocomplete = name === 'password' ? 'new-password' : 'off';
  if (name === 'username') input.autocomplete = 'username';
  if (name === 'password') {
    input.minLength = 12;
    input.maxLength = 256;
  }
  return el('label', 'field', label, input);
}
export function search(label: string, update: (query: string) => void) {
  const input = el('input', 'search');
  input.type = 'search';
  input.placeholder = label;
  input.setAttribute('aria-label', label);
  input.oninput = () => update(input.value.toLowerCase().trim());
  return input;
}
export async function lockEditor<T>(editor: HTMLElement, save: () => Promise<T>) {
  const enabled = editor.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
  >('input:enabled, select:enabled, textarea:enabled, button:enabled');
  for (const control of enabled) control.disabled = true;
  try {
    return await save();
  } finally {
    for (const control of enabled) control.disabled = false;
  }
}

export function form(
  label: string,
  fields: HTMLElement[],
  save: (data: FormData) => Promise<void>,
  cls = 'primary',
) {
  const alert = el('p', 'error');
  alert.setAttribute('role', 'alert');
  const submit = el('button', cls, label);
  submit.type = 'submit';
  const node = el('form', 'stack', ...fields, alert, submit);
  node.method = 'post';
  node.onsubmit = (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    alert.textContent = '';
    void save(new FormData(node))
      .catch((e: unknown) => {
        alert.textContent = e instanceof Error ? e.message : 'Unable to save changes.';
      })
      .finally(() => {
        submit.disabled = false;
      });
  };
  return node;
}
export function heading(name: string, hint: string, ...actions: Child[]) {
  return el(
    'header',
    'heading',
    el('div', '', el('h1', '', name), el('p', 'muted', hint)),
    ...actions,
  );
}
const defaultBrand = 'Srijika Studio';
export let brand = defaultBrand;
export function setBrand(value: string) {
  brand = value;
}
function brandMark() {
  if (brand !== defaultBrand) return el('span', 'mark custom-mark', el('i'), el('i'), el('i'));
  // The static admin only accepts same-origin images. Inline the bundled artwork.
  const mark = new DOMParser().parseFromString(srijikaMark, 'image/svg+xml').documentElement;
  mark.setAttribute('class', 'mark');
  return mark;
}
export function logo() {
  const mark = brandMark();
  mark.setAttribute('aria-hidden', 'true');
  return el('div', 'brand', mark, el('strong', '', brand));
}
export function value(raw: unknown): string {
  if (raw == null) return '—';
  if (typeof raw === 'boolean') return raw ? 'Yes' : 'No';
  if (typeof raw === 'string' || typeof raw === 'number') return String(raw);
  return JSON.stringify(raw) ?? '—';
}
