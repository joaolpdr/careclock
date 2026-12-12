import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';

import { doseLogs, medications, type DoseLogRow, type DoseStatus } from '../schema';
import type { AppDatabase } from '../types';

export interface RecordDetails {
  /** Horário real da tomada ("tomei em outro horário"). Padrão: agora. */
  takenAt?: Date;
  /** Obrigatório para SNOOZED. */
  snoozedUntil?: Date;
  /** Motivo de ter pulado. */
  note?: string | null;
  recordedByProfileId?: number | null;
}

export function createDoseLogRepository(db: AppDatabase) {
  return {
    /**
     * Registra (ou corrige) o status de uma dose e ajusta o estoque de forma atômica:
     * - virar TAKEN desconta a dose do estoque;
     * - deixar de ser TAKEN devolve a quantidade descontada.
     */
    record(medicationId: number, scheduledAt: Date, status: DoseStatus, now: Date, details: RecordDetails = {}): DoseLogRow {
      const extra = {
        takenAt: status === 'TAKEN' ? (details.takenAt ?? now) : null,
        snoozedUntil: status === 'SNOOZED' ? (details.snoozedUntil ?? null) : null,
        note: status === 'SKIPPED' ? (details.note ?? null) : null,
        recordedByProfileId: details.recordedByProfileId ?? null,
      };
      if (status === 'SNOOZED' && !extra.snoozedUntil) throw new Error('Informe até quando adiar');
      return db.transaction((tx) => {
        const med = tx.select().from(medications).where(eq(medications.id, medicationId)).get();
        if (!med) throw new Error('Medicamento não encontrado');

        const previous = tx
          .select()
          .from(doseLogs)
          .where(and(eq(doseLogs.medicationId, medicationId), eq(doseLogs.scheduledAt, scheduledAt)))
          .get();

        const wasTaken = previous?.status === 'TAKEN';
        const isTaken = status === 'TAKEN';
        const amount = wasTaken ? previous.amount : med.doseAmount;

        if (isTaken !== wasTaken) {
          const delta = isTaken ? -amount : amount;
          tx.update(medications)
            .set({ stockQuantity: sql`max(0, ${medications.stockQuantity} + ${delta})` })
            .where(eq(medications.id, medicationId))
            .run();
        }

        return tx
          .insert(doseLogs)
          .values({ medicationId, scheduledAt, status, recordedAt: now, amount, ...extra })
          .onConflictDoUpdate({
            target: [doseLogs.medicationId, doseLogs.scheduledAt],
            set: { status, recordedAt: now, amount, ...extra },
          })
          .returning()
          .get();
      });
    },

    /** Desfaz o registro de uma dose. Se ela estava TAKEN, devolve a quantidade ao estoque (US-20). */
    undo(medicationId: number, scheduledAt: Date): void {
      db.transaction((tx) => {
        const where = and(eq(doseLogs.medicationId, medicationId), eq(doseLogs.scheduledAt, scheduledAt));
        const previous = tx.select().from(doseLogs).where(where).get();
        if (!previous) return;
        if (previous.status === 'TAKEN') {
          tx.update(medications)
            .set({ stockQuantity: sql`${medications.stockQuantity} + ${previous.amount}` })
            .where(eq(medications.id, medicationId))
            .run();
        }
        tx.delete(doseLogs).where(where).run();
      });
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
