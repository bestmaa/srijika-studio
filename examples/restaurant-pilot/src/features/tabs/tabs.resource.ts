export default {
  id: 'tabs',
  fields: {
    id: { type: 'uuid', primary: true },
    request_key: { type: 'text', required: true, unique: true, writable: true, filter: true },
    meal_id: { type: 'uuid', required: true, references: 'meals.id', writable: true, filter: true },
    quantity: { type: 'integer', required: true, writable: true },
    state: { type: 'text', filter: true },
    total_cents: { type: 'integer' },
  },
  operations: {
    list: { policy: 'reader' },
    read: { policy: 'reader' },
    create: { policy: 'editor' },
  },
} as const;
