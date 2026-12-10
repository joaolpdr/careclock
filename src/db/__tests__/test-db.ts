import path from 'node:path';

import { drizzle } from 'drizzle-orm/sql-js';
import { migrate } from 'drizzle-orm/sql-js/migrator';
import initSqlJs from 'sql.js';

import * as schema from '../schema';
import type { AppDatabase } from '../types';

/** Banco SQLite em memória com as mesmas migrations do app. */
export async function createTestDatabase(): Promise<AppDatabase> {
  const SQL = await initSqlJs();
  const client = new SQL.Database();
  client.run('PRAGMA foreign_keys = ON;');
  const db = drizzle(client, { schema });
  migrate(db, { migrationsFolder: path.resolve(__dirname, '../../../drizzle') });
  return db as unknown as AppDatabase;
}
