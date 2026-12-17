export default {
  id: 'preparations',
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
    state: { type: 'text', filter: true },
  },
  operations: {
    list: { policy: 'reader' },
    read: { policy: 'reader' },
    create: { policy: 'editor' },
  },
} as const;
