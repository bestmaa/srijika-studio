import type { Meal, Tab } from './client.mjs';
import { actions, type Desk } from './transaction.js';
import { dollars, element, ticket } from './view.js';
const titles = { Waiter: 'New order', Kitchen: 'Kitchen queue', Cashier: 'Checkout' };

export function tickets(rows: Tab[], meal: Meal, desk: Desk) {
  const { role } = desk;
  const active = role === 'Kitchen' ? 'placed' : 'ready';
  const count = rows.filter((row) => row.state === active).length;
  element('heading').textContent = titles[role];
  element('workload').hidden = role === 'Waiter';
  element('metric').textContent = role === 'Kitchen' ? 'TO PREPARE' : 'AWAITING PAYMENT';
  element('waiting').textContent = String(count);
  element('next').textContent = count ? 'Review the highlighted tickets below.' : 'All caught up.';
  element('count').textContent = String(rows.length);
  element('empty').hidden = rows.length > 0;
  const template = element<HTMLTemplateElement>('ticket');
  for (const row of rows.sort((a, b) => Number(b.state === active) - Number(a.state === active))) {
    const li = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
    li.dataset['id'] = row.id;
    li.querySelector('.reference')!.textContent = ticket(row.id);
    li.querySelector('.item')!.textContent = row.quantity + ' × ' + meal.title;
    li.querySelector('.amount')!.textContent = dollars(row.total_cents);
    li.querySelector('.state')!.textContent = row.state;
    li.querySelector('.state')!.classList.add(row.state);
    actions(li, row, desk);
    element('tickets').append(li);
  }
}
