import { eq } from 'drizzle-orm';

import { syncEvents } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

/**
 * A pessoa viu o aviso e o dispensou. Para uma criação de paciente recusada, dispensar também libera
 * uma nova tentativa (o serviço da conta deixa de pular aquele perfil).
 */
export function dismissSyncEvent(db: AppDatabase, id: number): void {
  db.delete(syncEvents).where(eq(syncEvents.id, id)).run();
}
