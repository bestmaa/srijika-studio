import { settings } from './native-python/settings.js';
import { inventory } from './native-python/inventory.js';
import { reporting } from './native-python/reporting.js';
import { notifications } from './native-python/notifications.js';
import { files } from './native-python/file-upload.js';

export const pythonModules: Record<string, Record<string, string>> = {
  settings,
  inventory,
  reporting,
  notifications,
  'file-upload': files,
};
