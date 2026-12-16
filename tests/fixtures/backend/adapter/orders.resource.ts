export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    note: { type: 'text', writable: true, required: true },
    internal_note: { type: 'text', private: true },
  },
  operations: { create: { policy: 'staff' } },
} as const;
