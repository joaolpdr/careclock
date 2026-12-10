import { desc, eq } from 'drizzle-orm';

import { parseLocalDate } from '@/domain/dates';

import { prescriptions, type NewPrescriptionRow, type PrescriptionRow } from '../schema';
import type { AppDatabase } from '../types';

export type PrescriptionInput = Omit<NewPrescriptionRow, 'id' | 'createdAt'>;

export function createPrescriptionRepository(db: AppDatabase) {
  return {
    add(input: PrescriptionInput): PrescriptionRow {
      parseLocalDate(input.issuedOn);
      if (!(input.validityDays > 0)) throw new Error('A validade deve ser maior que zero');
      return db.insert(prescriptions).values(input).returning().get();
    },

    /** Receita vigente = a emitida mais recentemente. */
    current(medicationId: number): PrescriptionRow | undefined {
      return db
        .select()
        .from(prescriptions)
        .where(eq(prescriptions.medicationId, medicationId))
        .orderBy(desc(prescriptions.issuedOn), desc(prescriptions.id))
        .get();
    },

    history(medicationId: number): PrescriptionRow[] {
      return db
        .select()
        .from(prescriptions)
        .where(eq(prescriptions.medicationId, medicationId))
        .orderBy(desc(prescriptions.issuedOn), desc(prescriptions.id))
        .all();
    },
  };
}

export type PrescriptionRepository = ReturnType<typeof createPrescriptionRepository>;
