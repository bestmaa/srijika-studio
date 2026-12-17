export default {
  id: 'meals',
  fields: {
    id: { type: 'uuid', primary: true },
    title: { type: 'text', required: true, filter: true, sort: true },
    price_cents: { type: 'integer', required: true, sort: true },
    stock: { type: 'integer', required: true },
  },
  operations: {
    list: { policy: 'reader' },
    read: { policy: 'reader' },
  },
} as const;
