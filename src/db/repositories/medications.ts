import { and, asc, desc, eq, sql } from 'drizzle-orm';

import type { LocalDate, Schedule } from '@/domain/types';

import { assertValidMedication, scheduleToRow, toMedicationPlan } from '../mappers';
import { medications, type MedicationRow, type NewMedicationRow } from '../schema';
import type { AppDatabase } from '../types';

export type MedicationInput = Omit<
  NewMedicationRow,
  'id' | 'createdAt' | 'archived' | 'endedOn' | 'scheduleKind' | 'scheduleTimes' | 'intervalHours'
> & { schedule: Schedule };

function toRow(input: Partial<MedicationInput>): Partial<NewMedicationRow> {
  const { schedule, ...rest } = input;
  return schedule ? { ...rest, ...scheduleToRow(schedule) } : rest;
}

export function createMedicationRepository(db: AppDatabase) {
  const get = (id: number): MedicationRow | undefined =>
    db.select().from(medications).where(eq(medications.id, id)).get();

  const getOrThrow = (id: number): MedicationRow => {
    const row = get(id);
    if (!row) throw new Error('Medicamento não encontrado');
    return row;
  };

  return {
    get,

    listByProfile(profileId: number, options: { includeArchived?: boolean } = {}): MedicationRow[] {
      const filter = options.includeArchived
        ? eq(medications.profileId, profileId)
        : and(eq(medications.profileId, profileId), eq(medications.archived, false));
      return db.select().from(medications).where(filter).orderBy(asc(medications.name)).all();
    },

    listActive(): MedicationRow[] {
      return db.select().from(medications).where(eq(medications.archived, false)).all();
    },

    create(input: MedicationInput): MedicationRow {
      const row = toRow(input) as NewMedicationRow;
      assertValidMedication(row, toMedicationPlan(row as MedicationRow));
      return db.insert(medications).values(row).returning().get();
    },

    update(id: number, input: Partial<MedicationInput>): MedicationRow {
      const merged = { ...getOrThrow(id), ...toRow(input) } as MedicationRow;
      assertValidMedication(merged, toMedicationPlan(merged));
      return db.update(medications).set(toRow(input)).where(eq(medications.id, id)).returning().get();
    },

    /** Encerra o tratamento: some das listas e dos lembretes, mas o histórico fica guardado. */
    archive(id: number, endedOn: LocalDate): void {
      getOrThrow(id);
      db.update(medications).set({ archived: true, endedOn }).where(eq(medications.id, id)).run();
    },

    /** Volta a tomar um remédio encerrado. */
    unarchive(id: number): void {
      getOrThrow(id);
      db.update(medications)
        .set({ archived: false, endedOn: null })
        .where(eq(medications.id, id))
        .run();
    },

    listArchived(profileId: number): MedicationRow[] {
      return db
        .select()
        .from(medications)
        .where(and(eq(medications.profileId, profileId), eq(medications.archived, true)))
        .orderBy(desc(medications.endedOn))
        .all();
    },

    remove(id: number): void {
      db.delete(medications).where(eq(medications.id, id)).run();
    },

    /** Soma (ou subtrai, se negativo) ao estoque, sem deixar abaixo de zero. */
    adjustStock(id: number, delta: number): MedicationRow {
      getOrThrow(id);
      return db
        .update(medications)
        .set({ stockQuantity: sql`max(0, ${medications.stockQuantity} + ${delta})` })
        .where(eq(medications.id, id))
        .returning()
        .get();
    },

    setStock(id: number, quantity: number): MedicationRow {
      if (!(quantity >= 0)) throw new Error('O estoque não pode ser negativo');
      getOrThrow(id);
      return db
        .update(medications)
        .set({ stockQuantity: quantity })
        .where(eq(medications.id, id))
        .returning()
        .get();
    },
  };
}

export type MedicationRepository = ReturnType<typeof createMedicationRepository>;
