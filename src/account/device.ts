import { Directory, Paths } from 'expo-file-system';
import * as Notifications from 'expo-notifications';

import type { DeviceCleanup } from './ports';

/** A mesma pasta de `src/data/prescription-photo.ts` e `src/sync/photo-files.ts`. */
const PHOTO_FOLDER = 'receitas';

export const deviceCleanup: DeviceCleanup = {
  async cancelReminders() {
    await Notifications.cancelAllScheduledNotificationsAsync();
    // As já mostradas também saem: o texto traz o nome do remédio.
    await Notifications.dismissAllNotificationsAsync();
  },

  async deleteAllPhotos() {
    const folder = new Directory(Paths.document, PHOTO_FOLDER);
    if (folder.exists) folder.delete();
  },
};
