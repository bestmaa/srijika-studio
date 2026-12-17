import { createClient, type List } from './client.mjs';
import { session } from './auth.js';
import { menu } from './menu.js';
import { tickets } from './tickets.js';
import { element, run, type Station } from './view.js';

async function all<T>(list: List<T>) {
  const rows: T[] = [];
  for (;;) {
    const { data, page } = await list.list({ query: { limit: 100, offset: rows.length } });
    rows.push(...data);
    if (!page.hasMore) return rows;
  }
}
export async function refresh(role: Station, note = '') {
  const api = createClient({ baseUrl: location.origin });
  const again = (message: string) => refresh(role, message);
  const [meals, tabs, receipts] = await Promise.all([
    all(api.meals),
    all(api.tabs),
    role === 'Cashier' ? all(api.receipts) : [],
  ]);
  if (!meals[0]) throw new Error('Menu unavailable.');
  session(role);
  element('refresh').onclick = () => run(() => again(''));
  element('feedback').textContent = note;
  menu(meals[0], role === 'Waiter' ? again : null);
  tickets(tabs, meals[0], { role, again, receipts });
}
