import { integer, relation, text, unique, type ModuleDefinition } from './definition.js';

export const definition: ModuleDefinition = {
  name: 'billing',
  version: 1,
  depends: ['auth'],
  resources: {
    billing_entries: {
      ticket: unique,
      amount_minor: integer,
      currency: text,
      actor: relation('accounts'),
      created: text,
    },
  },
  files: {
    'index.ts': String.raw`import type { Routes } from '../types.ts';
import { ensure, number, owner, text } from '../input.ts';
import { first, put, rows } from '../db.ts';

export const routes: Routes = {
  'POST record': async c => {
    const actor = owner(c).id;
    ensure(Object.keys(c.body).every(key => ['ticket','amount_minor','currency'].includes(key)));
    const ticket = text(c.body, 'ticket', 64);
    const currency = text(c.body, 'currency', 3);
    ensure(/^[a-zA-Z0-9_-]+$/.test(ticket) && /^[A-Z]{3}$/.test(currency));
    const amount_minor = number(c.body, 'amount_minor', 1);
    ensure(!await first(c.db,'billing_entries','ticket',ticket), 409, 'Ticket already recorded.');
    const entry = { ticket, amount_minor, currency, actor, created:new Date().toISOString() };
    c.target = await put(c.db, 'billing_entries', entry);
    return { id:c.target, ...entry };
  },
  'GET list': async c => {
    owner(c);
    return rows(c.db, 'billing_entries', 'ORDER BY created DESC, id LIMIT 100');
  },
};
`,
  },
};
