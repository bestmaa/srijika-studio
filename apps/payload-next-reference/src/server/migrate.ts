import { writeSync } from 'node:fs';
import payload from 'payload';
import config from '../payload.config';
import { migrations } from '../migrations/index';

// Keep the entry point pending until the database confirms the migration.
process.env['PAYLOAD_MIGRATING'] = 'true';
await payload.init({ config, disableOnInit: true });
try {
  await payload.db.migrate();
  const applied = await payload.find({
    collection: 'payload-migrations',
    limit: 0,
    depth: 0,
    overrideAccess: true,
  });
  if (
    !migrations.length ||
    migrations.some(({ name }) => !applied.docs.some((row) => row['name'] === name))
  ) {
    throw new Error('Migration history does not match the bundled migrations.');
  }
  await payload.find({ collection: 'posts', depth: 0, limit: 1, overrideAccess: true });
} finally {
  await payload.destroy();
}
writeSync(1, 'Srijika migration verified.\n');
process.exit(0);
