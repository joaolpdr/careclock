import { count, eq, sql } from 'drizzle-orm';

import { account, medications, outbox, profiles, type AccountRow } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

/** Tabelas que o SQLite e o Drizzle mantêm: nunca são esvaziadas. */
const SYSTEM_TABLES = ['__drizzle_migrations'];

export function localCounts(db: AppDatabase): { profiles: number; medications: number } {
  return {
    profiles: db.select({ n: count() }).from(profiles).get()?.n ?? 0,
    medications: db.select({ n: count() }).from(medications).get()?.n ?? 0,
  };
}

export function pendingOperations(db: AppDatabase): number {
  return db.select({ n: count() }).from(outbox).get()?.n ?? 0;
}

export function readAccount(db: AppDatabase): AccountRow | undefined {
  return db.select().from(account).get();
}

/** Grava a conta deste celular (sempre uma linha só). */
export function saveAccount(db: AppDatabase, row: { id: string; email: string; consentVersion: string | null }): void {
  db.transaction((tx) => {
    tx.delete(account).run();
    tx.insert(account).values(row).run();
  });
}

export function setConsentVersion(db: AppDatabase, id: string, version: string): void {
  db.update(account).set({ consentVersion: version }).where(eq(account.id, id)).run();
}

/**
 * Esvazia todas as tabelas do banco local, menos as das migrations e as de `keep`.
 * Lê a lista do próprio banco: uma tabela nova entra sem ninguém lembrar de pôr aqui.
 */
export function wipeLocalData(db: AppDatabase, keep: string[] = []): void {
  const skip = new Set([...SYSTEM_TABLES, ...keep]);
  const tables = db
    .all<{ name: string }>(sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%'`)
    .map((t) => t.name)
    .filter((name) => !skip.has(name));
  db.transaction((tx) => {
    // As chaves estrangeiras têm `on delete cascade`: a ordem não importa.
    for (const name of tables) tx.run(sql.raw(`delete from "${name.replace(/"/g, '""')}"`));
  });
}

/** Nome com que a pessoa aparece para os outros cuidadores: o do titular, ou o começo do e-mail. */
export function memberName(db: AppDatabase, email: string): string {
  const owner = db.select({ name: profiles.name }).from(profiles).where(eq(profiles.isOwner, true)).get();
  const name = owner?.name.trim() || email.split('@')[0] || 'Eu';
  return [...name].slice(0, 60).join('');
}
