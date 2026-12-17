export default {
  id: 'orders',
  fields: { id: { type: 'uuid', primary: true }, shipping_cents: { type: 'integer' } },
  operations: {
    quote: { policy: 'operator', input: { grams: { type: 'integer', required: true } } },
  },
} as const;
