import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import {
  doseConflicts,
  doseLogs,
  medications,
  members,
  outbox,
  prescriptions,
  profiles,
  stockMovements,
  syncEvents,
  syncPatients,
  uuidSql,
} from '@/db/schema';
import type { AppDatabase } from '@/db/types';

import type { RemotePatientSummary } from './types';

/** Pacientes que o servidor já confirmou. Leia ANTES de pedir a lista: quem for criado durante a espera não pode parecer perdido. */
export function confirmedPatients(db: AppDatabase): string[] {
  return db
    .select({ uid: syncPatients.patientUid })
    .from(syncPatients)
    .where(isNotNull(syncPatients.memberUid))
    .all()
    .map((p) => p.uid);
}

/** Acerta os pacientes deste aparelho com a lista do servidor. */
export function reconcilePatients(db: AppDatabase, confirmedBefore: string[], remote: RemotePatientSummary[]): void {
  db.transaction((t) => {
    const tx = t as unknown as AppDatabase;
    for (const { patient_id: patientUid, member_id: memberUid, role, is_self } of remote) {
      const isSelf = is_self === true;
      tx.insert(syncPatients)
        .values({ patientUid, memberUid, role, isSelf })
        .onConflictDoUpdate({ target: syncPatients.patientUid, set: { memberUid, role, isSelf } })
        .run();
      if (isSelf) becomeOwner(tx, patientUid);
    }
    const listed = new Set(remote.map((p) => p.patient_id));
    for (const uid of confirmedBefore) if (!listed.has(uid)) loseAccess(tx, uid);
  });
}

/**
 * O paciente "eu" da conta vira o titular deste celular. Nunca cria um segundo titular: se já há outro,
 * o perfil continua dependente (o plano de login evita esse caso; ver docs/CONTA.md, item 3).
 */
export function becomeOwner(tx: AppDatabase, patientUid: string): void {
  const owner = tx.select({ uid: profiles.uid }).from(profiles).where(eq(profiles.isOwner, true)).get();
  if (owner) return;
  tx.update(profiles).set({ isOwner: true }).where(eq(profiles.uid, patientUid)).run();
}

function loseAccess(tx: AppDatabase, patientUid: string): void {
  const pending = tx
    .select({ operation: outbox.operation })
    .from(outbox)
    .where(eq(outbox.patientUid, patientUid))
    .all();
  const leaving = pending.some(({ operation }) => operation.fn === 'delete_patient' || operation.fn === 'leave_patient');
  const profile = tx.select().from(profiles).where(eq(profiles.uid, patientUid)).get();
  forgetPatient(tx, patientUid);
  if (!profile) return;
  if (profile.isOwner) makeLocal(tx, profile.id);
  else tx.delete(profiles).where(eq(profiles.id, profile.id)).run();
  if (!leaving) tx.insert(syncEvents).values({ patientUid, kind: 'access_lost', payload: { name: profile.name, unsent: pending.length } }).run();
}

/** Encerra a sincronização do paciente. Os avisos saem junto: eles guardam doses e anotações dele. */
export function forgetPatient(tx: AppDatabase, patientUid: string): void {
  for (const table of [outbox, syncEvents, syncPatients]) tx.delete(table).where(eq(table.patientUid, patientUid)).run();
}

/** O paciente continua neste aparelho, como um paciente novo: os `uid` antigos já têm dono no servidor. */
export function makeLocal(tx: AppDatabase, profileId: number): void {
  const ids = tx.select({ id: medications.id }).from(medications).where(eq(medications.profileId, profileId));
  const unconfirmed = { uid: uuidSql, version: null };

  // `stock_uid` passa pelo `id` do movimento enquanto os `uid` mudam.
  const ofDoses = and(inArray(doseLogs.medicationId, ids), isNotNull(doseLogs.stockUid));
  tx.update(doseLogs).set({ stockUid: sql`(select m.id from stock_movements m where m.uid = dose_logs.stock_uid)` }).where(ofDoses).run();
  tx.update(stockMovements).set(unconfirmed).where(inArray(stockMovements.medicationId, ids)).run();
  tx.update(doseLogs)
    .set({ stockUid: sql`(select m.uid from stock_movements m where m.id = cast(dose_logs.stock_uid as integer))` })
    .where(ofDoses)
    .run();

  tx.update(doseLogs).set({ ...unconfirmed, recordedByMember: null }).where(inArray(doseLogs.medicationId, ids)).run();
  tx.update(prescriptions).set({ ...unconfirmed, photoPath: null }).where(inArray(prescriptions.medicationId, ids)).run();
  tx.delete(doseConflicts).where(inArray(doseConflicts.medicationId, ids)).run();
  tx.update(medications).set(unconfirmed).where(eq(medications.profileId, profileId)).run();
  tx.delete(members).where(eq(members.profileId, profileId)).run();
  tx.update(profiles).set({ uid: uuidSql }).where(eq(profiles.id, profileId)).run();
}
