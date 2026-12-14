import { and, eq, sql } from 'drizzle-orm';

import { outbox, syncPatients, uuidSql, type SyncPatientRow } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

import { assertAccepted } from './to-wire';
import type { Operation } from './types';

/** Situação do paciente na sincronização. Indefinido = só existe neste aparelho. */
export function syncStateOf(tx: AppDatabase, patientUid: string): SyncPatientRow | undefined {
  return tx.select().from(syncPatients).where(eq(syncPatients.patientUid, patientUid)).get();
}

export function hasPending(tx: AppDatabase, patientUid: string): boolean {
  return tx.select({ id: outbox.id }).from(outbox).where(eq(outbox.patientUid, patientUid)).limit(1).get() !== undefined;
}

/**
 * Põe a operação na fila de envio se o paciente é sincronizado; senão, não faz nada.
 * Chame na mesma transação da mudança: se o servidor recusaria os dados, lança erro e nada fica gravado.
 */
export function enqueue(tx: AppDatabase, patientUid: string, operation: Operation): void {
  if (!syncStateOf(tx, patientUid)) return;
  enqueueAll(tx, patientUid, [operation]);
}

const BLOCK = 200;

/** Muitas operações de um paciente que já se sabe sincronizado. Em blocos: o SQLite limita os parâmetros por comando. */
export function enqueueAll(tx: AppDatabase, patientUid: string, operations: Operation[]): void {
  operations.forEach(assertAccepted);
  const createdAt = new Date();
  for (let i = 0; i < operations.length; i += BLOCK) {
    tx.insert(outbox)
      .values(operations.slice(i, i + BLOCK).map((operation) => ({ patientUid, operation, createdAt })))
      .run();
  }
}

/** Tira da fila um registro de dose que nunca foi enviado. Falso = o servidor pode já conhecê-lo. */
export function dropUnsentDose(tx: AppDatabase, patientUid: string, doseUid: string): boolean {
  const dropped = tx
    .delete(outbox)
    .where(
      and(
        eq(outbox.patientUid, patientUid),
        eq(outbox.attempts, 0),
        sql`json_extract(${outbox.operation}, '$.fn') = 'record_dose'`,
        sql`json_extract(${outbox.operation}, '$.args.p_id') = ${doseUid}`,
      ),
    )
    .returning({ id: outbox.id })
    .all();
  return dropped.length > 0;
}

/**
 * Exclusão do paciente: nada mais dele precisa ser enviado. `sync_patients` fica até o servidor confirmar,
 * para o paciente não ser baixado de volta.
 */
export function enqueuePatientRemoval(tx: AppDatabase, patientUid: string): void {
  const state = syncStateOf(tx, patientUid);
  if (!state) return;
  const neverSent = tx
    .select({ id: outbox.id })
    .from(outbox)
    .where(
      and(eq(outbox.patientUid, patientUid), eq(outbox.attempts, 0), sql`json_extract(${outbox.operation}, '$.fn') = 'create_patient'`),
    )
    .get();
  tx.delete(outbox).where(eq(outbox.patientUid, patientUid)).run();
  if (neverSent) tx.delete(syncPatients).where(eq(syncPatients.patientUid, patientUid)).run();
  else enqueue(tx, patientUid, { fn: state.role === 'PRINCIPAL' ? 'delete_patient' : 'leave_patient', args: { p_patient: patientUid } });
}

export function newUid(tx: AppDatabase): string {
  return tx.get<{ uid: string }>(sql`select ${uuidSql} as uid`).uid;
}
