import { integer, relation, text, unique, type ModuleDefinition } from './definition.js';

export const definition: ModuleDefinition = {
  name: 'payroll',
  version: 1,
  depends: ['auth'],
  resources: {
    payroll_records: {
      reference: unique,
      employee: relation('accounts'),
      period: text,
      amount_minor: integer,
      currency: text,
      actor: relation('accounts'),
      modified: text,
    },
  },
  files: {
    'index.ts': String.raw`import type { Routes } from '../types.ts';
import { ensure, number, owner, text } from '../input.ts';
import { first, put, rows } from '../db.ts';

export const routes: Routes = {
  'POST save': async c => {
    const actor = owner(c).id;
    ensure(Object.keys(c.body).every(key => ['username','period','amount_minor','currency'].includes(key)));
    const username = text(c.body, 'username');
    const period = text(c.body, 'period', 7);
    const currency = text(c.body, 'currency', 3);
    ensure(/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(period) && /^[A-Z]{3}$/.test(currency));
    const amount_minor = number(c.body, 'amount_minor');
    const account = await first<{id:string;active:number}>(c.db,'accounts','username',username);
    ensure(account?.active, 404, 'Unknown active employee.');
    const employee = account.id;
    const reference = employee + ':' + period;
    const record = { reference, employee, period, amount_minor, currency, actor, modified:new Date().toISOString() };
    c.target = await put(c.db, 'payroll_records', record, 'reference');
    return { id:c.target, ...record };
  },
  'GET list': async c => {
    owner(c);
    return rows(c.db, 'payroll_records', 'ORDER BY modified DESC, id LIMIT 100');
  },
};
`,
  },
};
