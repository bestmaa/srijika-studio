export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    morning: { type: 'integer', writable: true, required: true },
    evening: { type: 'integer', writable: true, required: true },
    gross: { type: 'integer' },
    fee: { type: 'integer' },
  },
  operations: {
    create: { policy: 'operator' },
    read: { policy: 'operator' },
    summary: { policy: 'operator', input: { confirmed: { type: 'boolean', required: true } } },
  },
} as const;
