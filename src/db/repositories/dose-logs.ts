import { and, asc, eq, gte, lt, or, sql } from 'drizzle-orm';

import { doseKey, indexDoses, isSameDose } from '@/domain/dose-identity';
import { dropUnsentDose, enqueue, newUid, syncStateOf } from '@/sync/outbox';
import { doseOperation } from '@/sync/to-wire';

import { doseOwner } from '../mappers';
import {
  doseLogs,
  doseSnoozes,
  medications,
  profiles,
  type DoseLogRow,
  type DoseStatus,
  type MedicationRow,
  type SyncPatientRow,
} from '../schema';
import { addStockMovement, type MovementRef } from '../stock';
import type { AppDatabase } from '../types';

export interface RecordDetails {
  /** Horário real da tomada ("tomei em outro horário"). Padrão: agora. */
  takenAt?: Date;
  /** Motivo de ter pulado. */
  note?: string | null;
  recordedByProfileId?: number | null;
}

export function createDoseLogRepository(db: AppDatabase) {
  const getMedication = (tx: AppDatabase, id: number) => tx.select().from(medications).where(eq(medications.id, id)).get();

  const find = (tx: AppDatabase, med: MedicationRow, scheduledAt: Date): DoseLogRow | undefined => {
    const owner = doseOwner(med);
    const candidates = tx
      .select()
      .from(doseLogs)
      .where(
        and(
          eq(doseLogs.medicationId, med.id),
          or(eq(doseLogs.doseKey, doseKey(owner.schedule, scheduledAt, owner.timeZone)), eq(doseLogs.scheduledAt, scheduledAt)),
        ),
      )
      .all();
    return indexDoses(candidates)(owner, scheduledAt);
  };

  const syncOf = (tx: AppDatabase, med: MedicationRow): SyncPatientRow | undefined => {
    const patient = tx.select({ uid: profiles.uid }).from(profiles).where(eq(profiles.id, med.profileId)).get();
    return patient && syncStateOf(tx, patient.uid);
  };

  /**
   * Apaga o registro e devolve a quantidade logo antes do desconto original: o par se anula,
   * sem criar comprimido nem alterar uma contagem feita depois.
   */
  const removeLog = (tx: AppDatabase, med: MedicationRow, log: DoseLogRow, sync: SyncPatientRow | undefined) => {
    let returned: MovementRef | undefined;
    if (log.status === 'TAKEN') {
      if (log.stockClock != null) returned = addStockMovement(tx, med.id, 'DOSE', log.amount, { clock: log.stockClock - 1 });
      // Registro antigo. Se é sincronizado, o servidor não conhece o desconto e não devolve nada: aqui também não.
      else if (!sync) addStockMovement(tx, med.id, 'DOSE', log.amount);
    }
    tx.delete(doseLogs).where(eq(doseLogs.id, log.id)).run();
    if (sync && !dropUnsentDose(tx, sync.patientUid, log.uid)) {
      enqueue(tx, sync.patientUid, { fn: 'undo_dose', args: { p_record: log.uid, p_movement_id: returned?.uid ?? newUid(tx) } });
    }
  };

  const clearSnooze = (tx: AppDatabase, med: MedicationRow, scheduledAt: Date) => {
    const owner = doseOwner(med);
    for (const s of tx.select().from(doseSnoozes).where(eq(doseSnoozes.medicationId, med.id)).all()) {
      if (!isSameDose(s, owner, scheduledAt)) continue;
      tx.delete(doseSnoozes).where(and(eq(doseSnoozes.medicationId, med.id), eq(doseSnoozes.doseKey, s.doseKey))).run();
    }
  };

  return {
    /**
     * Registra uma dose e ajusta o estoque de forma atômica. Corrigir um registro é desfazer e registrar de novo:
     * - virar TAKEN desconta a dose do estoque;
     * - deixar de ser TAKEN devolve a quantidade descontada;
     * - continuar TAKEN mantém a quantidade e o momento do desconto.
     */
    record(medicationId: number, scheduledAt: Date, status: DoseStatus, now: Date, details: RecordDetails = {}): DoseLogRow {
      return db.transaction((t) => {
        const tx = t as unknown as AppDatabase;
        const med = getMedication(tx, medicationId);
        if (!med) throw new Error('Medicamento não encontrado');
        const sync = syncOf(tx, med);

        const previous = find(tx, med, scheduledAt);
        if (previous) removeLog(tx, med, previous, sync);
        clearSnooze(tx, med, scheduledAt);

        const isTaken = status === 'TAKEN';
        const stillTaken = isTaken && previous?.status === 'TAKEN' ? previous : undefined;
        const amount = previous?.status === 'TAKEN' ? previous.amount : med.doseAmount;
        // Dose antiga sem movimento próprio já saiu da contagem: corrigir não pode descontar outra vez.
        const alreadyCounted = stillTaken && stillTaken.stockClock == null && sync;
        const stock =
          isTaken && !alreadyCounted
            ? addStockMovement(tx, medicationId, 'DOSE', -amount, { clock: stillTaken?.stockClock ?? undefined })
            : undefined;

        const owner = doseOwner(med);
        const log = tx
          .insert(doseLogs)
          .values({
            medicationId,
            scheduledAt,
            doseKey: doseKey(owner.schedule, scheduledAt, owner.timeZone),
            status,
            recordedAt: now,
            amount,
            takenAt: isTaken ? (details.takenAt ?? now) : null,
            note: status === 'SKIPPED' ? (details.note ?? null) : null,
            recordedByProfileId: details.recordedByProfileId ?? null,
            recordedByMember: sync?.memberUid ?? null,
            stockUid: stock?.uid,
            stockClock: stock?.clock,
          })
          .returning()
          .get();
        if (sync) {
          // Só a hora mudou: o desconto fica no momento do original, o mesmo da devolução (`stock_clock - 1`).
          // Fora do modo offline o servidor poderia usar a hora dele e descontar por cima de uma contagem
          // feita depois, inclusive por outro celular que este ainda não recebeu.
          enqueue(tx, sync.patientUid, doseOperation(log, med.uid, stock && stillTaken ? true : undefined));
        }
        return log;
      });
    },

    /**
     * Adia o lembrete só neste aparelho. Se a dose já foi registrada, não faz nada:
     * um "lembrar em 10 min" atrasado não pode apagar o registro.
     */
    snooze(medicationId: number, scheduledAt: Date, until: Date): boolean {
      return db.transaction((t) => {
        const tx = t as unknown as AppDatabase;
        const med = getMedication(tx, medicationId);
        if (!med) throw new Error('Medicamento não encontrado');
        if (find(tx, med, scheduledAt)) return false;
        clearSnooze(tx, med, scheduledAt);
        const owner = doseOwner(med);
        tx.insert(doseSnoozes)
          .values({ medicationId, scheduledAt, doseKey: doseKey(owner.schedule, scheduledAt, owner.timeZone), until })
          .run();
        return true;
      });
    },

    /** Desfaz o registro de uma dose. Se ela estava TAKEN, devolve a quantidade ao estoque (US-20). */
    undo(medicationId: number, scheduledAt: Date): void {
      db.transaction((t) => {
        const tx = t as unknown as AppDatabase;
        const med = getMedication(tx, medicationId);
        if (!med) return;
        clearSnooze(tx, med, scheduledAt);
        const previous = find(tx, med, scheduledAt);
        if (previous) removeLog(tx, med, previous, syncOf(tx, med));
      });
    },

    /** Última dose registrada (tomada ou pulada): o mais tarde entre o horário previsto e o da tomada. */
    lastRecordedAt(medicationId: number): Date | null {
      const row = db
        .select({ at: sql<number | null>`max(max(${doseLogs.scheduledAt}, coalesce(${doseLogs.takenAt}, 0)))` })
        .from(doseLogs)
        .where(eq(doseLogs.medicationId, medicationId))
        .get();
      return row?.at != null ? new Date(row.at) : null;
    },

    /** Registros na janela `[from, to)` por horário previsto. */
    between(from: Date, to: Date, medicationId?: number): DoseLogRow[] {
      const window = and(gte(doseLogs.scheduledAt, from), lt(doseLogs.scheduledAt, to));
      return db
        .select()
        .from(doseLogs)
        .where(medicationId ? and(window, eq(doseLogs.medicationId, medicationId)) : window)
        .orderBy(asc(doseLogs.scheduledAt))
        .all();
    },
  };
}

export type DoseLogRepository = ReturnType<typeof createDoseLogRepository>;
