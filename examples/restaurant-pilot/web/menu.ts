import { createClient, type Meal } from './client.mjs';
import { dollars, element, run, ticket, type Refresh } from './view.js';

export function menu(meal: Meal, again: Refresh | null) {
  element('meal').textContent = meal.title;
  element('price').textContent = dollars(meal.price_cents);
  element('stock').textContent = meal.stock + ' in stock';
  element('editor').hidden = !again;
  const api = createClient({ baseUrl: location.origin });
  const less = element<HTMLButtonElement>('less'),
    more = element<HTMLButtonElement>('more');
  const submit = element<HTMLButtonElement>('submit');
  function change(quantity: number) {
    const input = { request_key: crypto.randomUUID(), meal_id: meal.id, quantity };
    element('total').textContent = dollars(meal.price_cents * quantity);
    element('quantity').textContent = String(quantity);
    less.disabled = quantity <= 1;
    more.disabled = quantity >= meal.stock;
    submit.disabled = !quantity;
    less.onclick = () => change(quantity - 1);
    more.onclick = () => change(quantity + 1);
    submit.onclick = () =>
      run(async () => {
        const { data } = await api.tabs.create({ input });
        await again!('Ticket ' + ticket(data.id) + ' sent to kitchen.');
      });
  }
  if (again) change(Math.min(1, meal.stock));
}
