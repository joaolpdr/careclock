import { drizzle } from 'drizzle-orm/expo-sqlite';
import { openDatabaseSync } from 'expo-sqlite';

import { createDoseLogRepository } from './repositories/dose-logs';
import { createMedicationRepository } from './repositories/medications';
import { createPrescriptionRepository } from './repositories/prescriptions';
import { createProfileRepository } from './repositories/profiles';
import { createSettingsRepository } from './repositories/settings';
import { createTripRepository } from './repositories/trips';
import * as schema from './schema';

const DATABASE_NAME = 'careclock.db';

export const expoDb = openDatabaseSync(DATABASE_NAME, { enableChangeListener: true });
expoDb.execSync('PRAGMA foreign_keys = ON;');

export const db = drizzle(expoDb, { schema });

export const repositories = {
  profiles: createProfileRepository(db),
  medications: createMedicationRepository(db),
  prescriptions: createPrescriptionRepository(db),
  doseLogs: createDoseLogRepository(db),
  settings: createSettingsRepository(db),
  trips: createTripRepository(db),
};
