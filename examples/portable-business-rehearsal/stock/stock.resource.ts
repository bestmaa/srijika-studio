export default {
  id: 'stock',
  fields: {
    id: { type: 'uuid', primary: true },
    sku: { type: 'text', required: true, writable: true, filter: true },
    available: { type: 'integer', required: true, writable: true },
    internal_note: { type: 'text', private: true },
  },
  operations: {
    list: { policy: 'stock-reader' },
    create: { policy: 'stock-editor' },
  },
} as const;
