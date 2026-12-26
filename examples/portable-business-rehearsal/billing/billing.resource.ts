export default {
  id: 'billing',
  fields: {
    id: { type: 'uuid', primary: true },
    sku: { type: 'text', required: true, writable: true },
    cents: { type: 'integer', required: true, writable: true },
  },
  operations: {
    list: { policy: 'billing-reader' },
    create: { policy: 'billing-editor' },
  },
} as const;
