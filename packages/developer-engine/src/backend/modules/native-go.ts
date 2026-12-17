import { fileupload } from './native-go/file-upload.js';
import { inventory } from './native-go/inventory.js';
import { notifications } from './native-go/notifications.js';
import { reporting } from './native-go/reporting.js';
import { settings } from './native-go/settings.js';

export const goModules: Record<string, Record<string, string>> = {
  settings,
  inventory,
  reporting,
  notifications,
  'file-upload': fileupload,
};
