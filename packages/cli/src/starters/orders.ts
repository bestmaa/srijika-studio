export const managedOrders = `export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    internal_note: { type: 'text', private: true },
    note: { type: 'text', writable: true, filter: true, sort: true },
  },
  operations: {
    list: { policy: 'reader' },
    read: { policy: 'reader' },
    create: { policy: 'editor' },
    update: { policy: 'editor' },
    delete: { policy: 'editor' },
  },
} as const;
`;
