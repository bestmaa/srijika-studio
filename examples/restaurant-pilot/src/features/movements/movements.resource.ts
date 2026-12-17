export default {
  id: 'movements',
  fields: {
    id: { type: 'uuid', primary: true },
    tab_id: { type: 'uuid', required: true, unique: true, references: 'tabs.id', filter: true },
    meal_id: { type: 'uuid', required: true, references: 'meals.id', filter: true },
    delta: { type: 'integer', required: true },
  },
  operations: {
    list: { policy: 'reader' },
    read: { policy: 'reader' },
  },
} as const;
