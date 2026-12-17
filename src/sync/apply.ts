import { and, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';
import type { AnySQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';

import {
  doseConflicts,
  doseLogs,
  doseSnoozes,
  medications,
  members,
  outbox,
  prescriptions,
  profiles,
  stockMovements,
  syncPatients,
  type NewMedicationRow,
} from '@/db/schema';
import { refreshStock } from '@/db/stock';
import type { AppDatabase } from '@/db/types';

import { becomeOwner } from './patients';
import type { ChangesPage, RemoteDose, RemoteTombstone } from './types';

/**
 * - `more` / `done`: aplicada; falta ou não falta página.
 * - `stale`: descartada, porque algo mudou aqui durante a espera. Volte a enviar a fila e peça de novo.
 * - `gone`: o paciente não é mais sincronizado.
 */
export type PageOutcome = 'more' | 'done' | 'stale' | 'gone';

/** Linhas por comando: longe do limite de parâmetros do SQLite, mesmo na tabela mais larga. */
const CHUNK = 200;

export function* chunks<T>(rows: T[], size = CHUNK): Generator<T[]> {
  for (let i = 0; i < rows.length; i += size) yield rows.slice(i, i + size);
}

/** O Postgres manda microssegundos e corta zeros finais; deixa sempre 3 casas, que todo motor JavaScript entende. */
const date = (value: string) => new Date(value.replace(/\.(\d+)/, (_, f: string) => `.${f.padEnd(3, '0').slice(0, 3)}`));
const dateOrNull = (value: string | null) => (value == null ? null : date(value));

/** Grava por `uid`. As colunas de `insertOnly` só valem para linha nova; as que não vieram em `rows` ficam como estão. */
function upsert<T extends SQLiteTable & { uid: AnySQLiteColumn }>(
  tx: AppDatabase,
  table: T,
  rows: T['$inferInsert'][],
  insertOnly: string[] = [],
): void {
  if (!rows.length) return;
  const columns = getTableColumns(table) as Record<string, AnySQLiteColumn>;
  const updated = Object.keys(rows[0]).filter((key) => key !== 'uid' && !insertOnly.includes(key));
  const set = Object.fromEntries(updated.map((key) => [key, sql`excluded.${sql.identifier(columns[key].name)}`]));
  for (const part of chunks(rows)) {
    tx.insert(table)
      .values(part as never)
      .onConflictDoUpdate({ target: table.uid, set: set as never })
      .run();
  }
}

/** Aplica uma página numa só transação: ou entra inteira, com o `cursor` novo, ou não entra. */
export function applyPage(db: AppDatabase, patientUid: string, after: number, page: ChangesPage): PageOutcome {
  return db.transaction((t) => {
    const tx = t as unknown as AppDatabase;
    const state = tx.select().from(syncPatients).where(eq(syncPatients.patientUid, patientUid)).get();
    if (!state) return 'gone';
    if (state.cursor !== after) return 'stale';
    if (tx.select({ id: outbox.id }).from(outbox).where(eq(outbox.patientUid, patientUid)).limit(1).get()) return 'stale';
    if (!page.done && page.next <= after) throw new Error('A página recebida não avança');

    const profileId = saveProfile(tx, page);
    upsert(
      tx,
      members,
      page.members.map((m) => ({ uid: m.id, profileId, role: m.role, displayName: m.display_name, removedAt: dateOrNull(m.removed_at) })),
    );
    // Antes das linhas novas, para liberar os horários das doses excluídas.
    bury(tx, page.tombstones);
    saveMedications(tx, profileId, page);

    const ids = new Map(
      tx
        .select({ uid: medications.uid, id: medications.id })
        .from(medications)
        .where(eq(medications.profileId, profileId))
        .all()
        .map((m) => [m.uid, m.id]),
    );
    const medicationId = (uid: string): number => {
      const id = ids.get(uid);
      if (id === undefined) throw new Error('Chegou um registro de remédio desconhecido');
      return id;
    };
    const touched = new Set<number>();

    upsert(
      tx,
      prescriptions,
      page.prescriptions.map((p) => ({
        uid: p.id,
        medicationId: medicationId(p.medication_id),
        issuedOn: p.issued_on as `${number}-${number}-${number}`,
        validityDays: p.validity_days,
        prescriber: p.prescriber,
        photoPath: p.photo_path,
        createdAt: date(p.created_at),
        version: p.version,
      })),
    );
    saveDoses(tx, page.dose_records, medicationId, state.memberUid);
    upsert(
      tx,
      doseConflicts,
      page.dose_conflicts.map((c) => ({
        uid: c.id,
        medicationId: medicationId(c.medication_id),
        doseLogUid: c.dose_record_id,
        status: c.status,
        amount: c.amount,
        takenAt: dateOrNull(c.taken_at),
        note: c.note,
        recordedAt: date(c.recorded_at),
        recordedByMember: c.recorded_by,
        resolution: c.resolution,
        replaced: c.replaced,
        resolvedByMember: c.resolved_by,
        resolvedAt: dateOrNull(c.resolved_at),
      })),
    );
    upsert(
      tx,
      stockMovements,
      page.stock_movements.map((m) => {
        const id = medicationId(m.medication_id);
        touched.add(id);
        return { uid: m.id, medicationId: id, kind: m.kind, amount: m.amount, clock: m.clock, createdAt: date(m.created_at), version: m.version };
      }),
    );
    linkDosesToStock(tx, [...new Set([...touched, ...page.dose_records.map((d) => medicationId(d.medication_id))])]);

    if (page.done) for (const id of sweep(tx, profileId)) touched.add(id);
    for (const id of touched) refreshStock(tx, id);
    tx.update(syncPatients).set({ cursor: page.next }).where(eq(syncPatients.patientUid, patientUid)).run();
    return page.done ? 'done' : 'more';
  });
}

/** Cria ou atualiza o perfil e devolve o `id` dele. O fuso vale também para os remédios. */
function saveProfile(tx: AppDatabase, { patient }: ChangesPage): number {
  const row = {
    uid: patient.id,
    name: patient.name,
    relationship: patient.relationship,
    birthDate: patient.birth_date as `${number}-${number}-${number}` | null,
    color: patient.color,
    timeZone: patient.time_zone,
    createdAt: date(patient.created_at),
  };
  upsert(tx, profiles, [row]);
  if (tx.select({ isSelf: syncPatients.isSelf }).from(syncPatients).where(eq(syncPatients.patientUid, patient.id)).get()?.isSelf) {
    becomeOwner(tx, patient.id);
  }
  const { id } = tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.uid, patient.id)).get()!;
  tx.update(medications)
    .set({ timeZone: patient.time_zone })
    .where(and(eq(medications.profileId, id), sql`${medications.timeZone} is not ${patient.time_zone}`))
    .run();
  return id;
}

function saveMedications(tx: AppDatabase, profileId: number, page: ChangesPage): void {
  upsert(
    tx,
    medications,
    page.medications.map(
      (m) =>
        ({
          uid: m.id,
          profileId,
          name: m.name,
          activeIngredient: m.active_ingredient,
          catalogId: m.catalog_id,
          strength: m.strength,
          unit: m.unit,
          treatmentType: m.treatment_type,
          prescriptionType: m.prescription_type,
          startsAt: date(m.starts_at),
          durationDays: m.duration_days,
          scheduleKind: m.schedule_kind,
          scheduleTimes: m.schedule_times,
          intervalHours: m.interval_hours,
          doseAmount: m.dose_amount,
          unitsPerPackage: m.units_per_package,
          lowStockLeadDays: m.low_stock_lead_days,
          renewalLeadDays: m.renewal_lead_days,
          instructions: m.instructions,
          archived: m.archived,
          endedOn: m.ended_on,
          timeZone: page.patient.time_zone,
          createdAt: date(m.created_at),
          version: m.version,
          // Só até chegar o primeiro movimento de estoque.
          stockKnown: false,
        }) as NewMedicationRow,
    ),
    ['stockKnown'],
  );
}

/** `me`: membro deste aparelho no paciente. Registro local sem `recordedByMember` foi feito por ele. */
function saveDoses(tx: AppDatabase, doses: RemoteDose[], medicationId: (uid: string) => number, me: string | null): void {
  if (!doses.length) return;
  const rows = doses.map((d) => ({
    uid: d.id,
    medicationId: medicationId(d.medication_id),
    doseKey: d.dose_key,
    scheduledAt: date(d.scheduled_at),
    recordedAt: date(d.recorded_at),
    status: d.status,
    amount: d.amount,
    takenAt: dateOrNull(d.taken_at),
    note: d.note,
    recordedByMember: d.recorded_by,
    // O servidor não diz qual foi o movimento; `linkDosesToStock` o encontra.
    stockUid: null,
    stockClock: d.stock_clock,
    version: d.version,
  }));
  // Uma lista em JSON no lugar de um comando por dose: a primeira carga pode ter dezenas de milhares.
  const incoming = JSON.stringify(rows.map((r) => [r.medicationId, r.doseKey, r.scheduledAt.getTime(), r.uid, r.recordedByMember]));
  const value = (i: number) => sql.raw(`json_extract(r.value, '$[${i}]')`);
  // Outra pessoa refez o registro (mesmo `uid`, outro autor): o perfil local que registrou antes não é mais o autor.
  tx.run(sql`update dose_logs set recorded_by_profile_id = null where id in (
    select d.id from json_each(${incoming}) r cross join dose_logs d
      where d.uid = ${value(3)} and d.recorded_by_profile_id is not null and coalesce(d.recorded_by_member, ${me}) is not ${value(4)})`);
  // Outro registro da mesma dose já está morto no servidor. `cross join` fixa a ordem: cada item busca pelo índice.
  tx.run(sql`delete from dose_logs where id in (
    select d.id from json_each(${incoming}) r cross join dose_logs d
      where d.medication_id = ${value(0)} and d.dose_key = ${value(1)} and d.uid <> ${value(3)}
    union all
    select d.id from json_each(${incoming}) r cross join dose_logs d
      where d.scheduled_at = ${value(2)} and d.medication_id = ${value(0)} and d.uid <> ${value(3)})`);
  if (tx.select({ key: doseSnoozes.doseKey }).from(doseSnoozes).limit(1).get()) {
    tx.run(sql`delete from dose_snoozes where exists (select 1 from json_each(${incoming}) r
      where dose_snoozes.medication_id = ${value(0)} and (dose_snoozes.dose_key = ${value(1)} or dose_snoozes.scheduled_at = ${value(2)}))`);
  }
  upsert(tx, doseLogs, rows);
}

/** Reencontra o movimento que descontou cada dose. Ele pode vir na página seguinte à da dose. */
function linkDosesToStock(tx: AppDatabase, medicationIds: number[]): void {
  for (const ids of chunks(medicationIds)) {
    tx.update(doseLogs)
      .set({
        stockUid: sql`(select m.uid from stock_movements m where m.medication_id = dose_logs.medication_id
          and m.clock = dose_logs.stock_clock and m.kind = 'DOSE' and m.amount = -dose_logs.amount limit 1)`,
      })
      .where(and(inArray(doseLogs.medicationId, ids), isNull(doseLogs.stockUid), sql`${doseLogs.stockClock} is not null`))
      .run();
  }
}

const TOMBSTONE_TABLES = { medication: medications, prescription: prescriptions, dose_record: doseLogs, dose_conflict: doseConflicts };

function bury(tx: AppDatabase, tombstones: RemoteTombstone[]): void {
  for (const [kind, table] of Object.entries(TOMBSTONE_TABLES)) {
    const uids = tombstones.filter((t) => t.kind === kind).map((t) => t.id);
    for (const part of chunks(uids)) tx.delete(table).where(inArray(table.uid, part)).run();
  }
}

/** Remédios do perfil, para usar com `inArray`. */
const medicationsOf = (tx: AppDatabase, profileId: number) =>
  tx.select({ id: medications.id }).from(medications).where(eq(medications.profileId, profileId));

/** Apaga o que o servidor nunca confirmou (sobra de operação recusada). Devolve os remédios cujo estoque mudou. */
function sweep(tx: AppDatabase, profileId: number): number[] {
  tx.delete(medications).where(and(eq(medications.profileId, profileId), isNull(medications.version))).run();
  for (const table of [prescriptions, doseLogs]) {
    tx.delete(table).where(and(inArray(table.medicationId, medicationsOf(tx, profileId)), isNull(table.version))).run();
  }
  return tx
    .delete(stockMovements)
    .where(and(inArray(stockMovements.medicationId, medicationsOf(tx, profileId)), isNull(stockMovements.version)))
    .returning({ id: stockMovements.medicationId })
    .all()
    .map((m) => m.id);
}

/**
 * Há linha que o servidor não confirmou? Acontece, por exemplo, quando a operação foi aceita sem mudar nada lá
 * e a rede caiu antes do recebimento: a versão do paciente é a mesma, mas ainda falta a limpeza.
 */
export function hasUnconfirmedRows(db: AppDatabase, patientUid: string): boolean {
  const profile = db.select({ id: profiles.id }).from(profiles).where(eq(profiles.uid, patientUid)).get();
  if (!profile) return true;
  const ofProfile = eq(medications.profileId, profile.id);
  if (db.select({ id: medications.id }).from(medications).where(and(ofProfile, isNull(medications.version))).limit(1).get()) return true;
  return [prescriptions, doseLogs, stockMovements].some((table) =>
    db
      .select({ id: table.id })
      .from(table)
      .where(and(inArray(table.medicationId, medicationsOf(db, profile.id)), isNull(table.version)))
      .limit(1)
      .get(),
  );
}
