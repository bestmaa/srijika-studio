import { createClient, type Receipt, type Tab } from './client.mjs';
import { dollars, run, ticket, type Station, type Refresh } from './view.js';
export type Desk = { role: Station; receipts: Receipt[]; again: Refresh };
const api = createClient({ baseUrl: location.origin });

export function actions(li: HTMLElement, row: Tab, { role, again, receipts }: Desk) {
  const box = li.querySelector('.action')!;
  const receipt = receipts.find((x) => x.tab_id === row.id);
  if (receipt) box.textContent = 'Receipt ' + ticket(receipt.id);
  const prepare = role === 'Kitchen' && row.state === 'placed';
  const bill = role === 'Cashier' && row.state === 'ready';
  if (!prepare && !bill) return;
  li.classList.add('active');
  const action = document.createElement('button');
  action.className = 'primary';
  action.textContent = prepare ? 'Mark ready' : 'Collect ' + dollars(row.total_cents);
  action.onclick = () =>
    run(async () => {
      const input = { tab_id: row.id };
      if (prepare) {
        await api.preparations.create({ input });
        await again('Ticket ' + ticket(row.id) + ' is ready.');
      } else {
        const { data } = await api.receipts.create({ input });
        await again('Receipt ' + ticket(data.id) + ' · ' + dollars(data.total_cents) + ' paid.');
      }
    });
  box.append(action);
}
