import { asc, count, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';

import { account, appSettings, medications, outbox, prescriptions, profiles, syncPatients, type AccountRow, type ProfileRow } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

/** Tabelas que o SQLite e o Drizzle mantêm: nunca são esvaziadas. */
// O catálogo é dado público, igual para todos: sair da conta não o apaga.
const SYSTEM_TABLES = ['__drizzle_migrations', 'catalog_entries', 'catalog_barcodes'];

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
  db.transaction((tx) => wipeTables(tx as unknown as AppDatabase, keep));
}

/** Igual a `wipeLocalData`, dentro de uma transação já aberta (o plano `replace` grava a conta nova junto). */
export function wipeTables(tx: AppDatabase, keep: string[] = []): void {
  const skip = new Set([...SYSTEM_TABLES, ...keep]);
  const tables = tx
    .all<{ name: string }>(sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%'`)
    .map((t) => t.name)
    .filter((name) => !skip.has(name));
  // As chaves estrangeiras têm `on delete cascade`: a ordem não importa.
  for (const name of tables) tx.run(sql.raw(`delete from "${name.replace(/"/g, '""')}"`));
}

/** Usado quando não há titular com nome. Nunca o e-mail: os outros cuidadores veem este nome. */
export const DEFAULT_MEMBER_NAME = 'Cuidador';

/** Nome com que a pessoa aparece para os outros cuidadores: o do titular, ou "Cuidador". */
export function memberName(db: AppDatabase): string {
  const owner = db.select({ name: profiles.name }).from(profiles).where(eq(profiles.isOwner, true)).get();
  const name = owner?.name.trim() || DEFAULT_MEMBER_NAME;
  return [...name].slice(0, 60).join('');
}

/** Perfis deste celular que ainda não sincronizam, titular primeiro. */
export function unsyncedProfiles(db: AppDatabase): ProfileRow[] {
  return db
    .select({ profile: profiles })
    .from(profiles)
    .leftJoin(syncPatients, eq(syncPatients.patientUid, profiles.uid))
    .where(isNull(syncPatients.patientUid))
    .orderBy(desc(profiles.isOwner), asc(profiles.id))
    .all()
    .map((r) => r.profile);
}

/** O servidor já tem um paciente "eu" desta conta neste celular. */
export function hasServerSelf(db: AppDatabase): boolean {
  return !!db.select({ uid: syncPatients.patientUid }).from(syncPatients).where(eq(syncPatients.isSelf, true)).get();
}

/** Fotos que as receitas deste celular usam (caminhos relativos). */
export function photosInUse(db: AppDatabase): string[] {
  return db
    .select({ uri: prescriptions.photoUri })
    .from(prescriptions)
    .where(isNotNull(prescriptions.photoUri))
    .all()
    .map((p) => p.uri!);
}

export const hasMedications = (db: AppDatabase): boolean => localCounts(db).medications > 0;

/**
 * Limpeza do aparelho que falhou ao sair ou trocar os dados: tentada de novo ao abrir o app.
 * Fica em `app_settings` (gravada depois de esvaziar o banco), numa chave só desta parte do app.
 */
export const CLEANUP_KEY = 'account_cleanup_pending';

export interface PendingCleanup {
  photos: boolean;
  reminders: boolean;
}

export function readPendingCleanup(db: AppDatabase): PendingCleanup | null {
  const raw = db.select().from(appSettings).where(eq(appSettings.key, CLEANUP_KEY)).get()?.value;
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingCleanup>;
    return { photos: !!value.photos, reminders: !!value.reminders };
  } catch {
    return { photos: true, reminders: true };
  }
}

export function writePendingCleanup(db: AppDatabase, pending: PendingCleanup): void {
  if (!pending.photos && !pending.reminders) {
    db.delete(appSettings).where(eq(appSettings.key, CLEANUP_KEY)).run();
    return;
  }
  const value = JSON.stringify(pending);
  db.insert(appSettings)
    .values({ key: CLEANUP_KEY, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } })
    .run();
}
