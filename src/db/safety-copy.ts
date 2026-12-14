import { backupDatabaseSync, deleteDatabaseSync, openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

const COPY_NAME = 'careclock-antes-da-atualizacao.db';

function appliedMigrations(database: SQLiteDatabase): number {
  const table = database.getFirstSync(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'`);
  if (!table) return 0;
  return database.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM __drizzle_migrations')?.n ?? 0;
}

/**
 * Copia o banco antes de uma atualização que muda as tabelas. Chame antes das migrations.
 * A cópia só vive até a próxima abertura sem mudanças pendentes: guardá-la por mais tempo
 * manteria no aparelho dados que a pessoa já mandou apagar.
 */
export function protectBeforeMigrating(database: SQLiteDatabase, totalMigrations: number): void {
  const applied = appliedMigrations(database);
  if (applied === 0) return;
  if (applied < totalMigrations) {
    const copy = openDatabaseSync(COPY_NAME);
    try {
      backupDatabaseSync({ sourceDatabase: database, sourceDatabaseName: 'main', destDatabase: copy, destDatabaseName: 'main' });
    } finally {
      copy.closeSync();
    }
    return;
  }
  try {
    deleteDatabaseSync(COPY_NAME);
  } catch {
    // Não havia cópia: é o caso comum.
  }
}
