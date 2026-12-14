import { desc, eq } from 'drizzle-orm';

import { parseLocalDate } from '@/domain/dates';
import { enqueue, syncStateOf } from '@/sync/outbox';
import { prescriptionOperation, prescriptionPhotoPath } from '@/sync/to-wire';

import { medications, prescriptions, profiles, type NewPrescriptionRow, type PrescriptionRow } from '../schema';
import type { AppDatabase } from '../types';

export type PrescriptionInput = Omit<NewPrescriptionRow, 'id' | 'uid' | 'createdAt' | 'photoPath' | 'version'>;

/** Sem o `id` no meio: ele muda de um celular para outro, e todos precisam mostrar a mesma receita vigente. */
const newestFirst = [desc(prescriptions.issuedOn), desc(prescriptions.createdAt), desc(prescriptions.uid)];

export function createPrescriptionRepository(db: AppDatabase) {
  return {
    add(input: PrescriptionInput): PrescriptionRow {
      parseLocalDate(input.issuedOn);
      if (!(input.validityDays > 0)) throw new Error('A validade deve ser maior que zero');
      const prescriber = input.prescriber?.trim() || null;
      return db.transaction((t) => {
        const tx = t as unknown as AppDatabase;
        const row = tx.insert(prescriptions).values({ ...input, prescriber, createdAt: new Date() }).returning().get();
        const med = tx
          .select({ uid: medications.uid, patientUid: profiles.uid })
          .from(medications)
          .innerJoin(profiles, eq(profiles.id, medications.profileId))
          .where(eq(medications.id, input.medicationId))
          .get()!;
        if (!syncStateOf(tx, med.patientUid)) return row;

        const photoPath = row.photoUri ? prescriptionPhotoPath(med.patientUid, row.uid) : null;
        const sent = tx.update(prescriptions).set({ photoPath }).where(eq(prescriptions.id, row.id)).returning().get();
        enqueue(tx, med.patientUid, prescriptionOperation(sent, med.uid));
        return sent;
      });
    },

    /** Receita vigente = a emitida mais recentemente. */
    current(medicationId: number): PrescriptionRow | undefined {
      return db
        .select()
        .from(prescriptions)
        .where(eq(prescriptions.medicationId, medicationId))
        .orderBy(...newestFirst)
        .get();
    },

    history(medicationId: number): PrescriptionRow[] {
      return db
        .select()
        .from(prescriptions)
        .where(eq(prescriptions.medicationId, medicationId))
        .orderBy(...newestFirst)
        .all();
    },
  };
}

export type PrescriptionRepository = ReturnType<typeof createPrescriptionRepository>;
