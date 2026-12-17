export default {
  id: 'receipts',
  fields: {
    id: { type: 'uuid', primary: true },
    tab_id: {
      type: 'uuid',
      required: true,
      unique: true,
      references: 'tabs.id',
      writable: true,
      filter: true,
    },
    total_cents: { type: 'integer' },
  },
  operations: {
    list: { policy: 'reader' },
    read: { policy: 'reader' },
    create: { policy: 'editor' },
  },
} as const;
