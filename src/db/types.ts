import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

import type * as schema from './schema';

/**
 * Banco Drizzle síncrono — satisfeito tanto pelo expo-sqlite (app)
 * quanto pelo sql.js (testes).
 */
export type AppDatabase = BaseSQLiteDatabase<'sync', unknown, typeof schema>;
