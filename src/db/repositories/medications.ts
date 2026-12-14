import { and, asc, desc, eq } from 'drizzle-orm';

import type { LocalDate, Schedule } from '@/domain/types';
import { enqueue } from '@/sync/outbox';
import { changedFields, medicationData, movementOperation } from '@/sync/to-wire';

import { assertValidMedication, scheduleToRow, toMedicationPlan } from '../mappers';
import { medications, profiles, type MedicationRow, type NewMedicationRow } from '../schema';
import { addStockMovement } from '../stock';
import type { AppDatabase } from '../types';

export type MedicationInput = Omit<
  NewMedicationRow,
  'id' | 'uid' | 'version' | 'timeZone' | 'createdAt' | 'archived' | 'endedOn' | 'scheduleKind' | 'scheduleTimes' | 'intervalHours'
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

  const patientUidOf = (tx: AppDatabase, med: Pick<MedicationRow, 'profileId'>): string =>
    tx.select({ uid: profiles.uid }).from(profiles).where(eq(profiles.id, med.profileId)).get()!.uid;

  const addStockAndSend = (tx: AppDatabase, med: MedicationRow, kind: 'COUNT' | 'PURCHASE', amount: number) => {
    const ref = addStockMovement(tx, med.id, kind, amount);
    enqueue(tx, patientUidOf(tx, med), movementOperation({ ...ref, kind, amount }, med.uid));
  };

  const change = (tx: AppDatabase, before: MedicationRow, values: Partial<NewMedicationRow>) => {
    const after = tx.update(medications).set(values).where(eq(medications.id, before.id)).returning().get();
    const data = changedFields(medicationData(before), medicationData(after));
    if (!data) return;
    const patientUid = patientUidOf(tx, after);
    enqueue(tx, patientUid, { fn: 'save_medication', args: { p_patient: patientUid, p_id: after.uid, p_data: data } });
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
      return db.transaction((t) => {
        const tx = t as unknown as AppDatabase;
        const patient = tx.select().from(profiles).where(eq(profiles.id, row.profileId)).get();
        const { stockQuantity = 0, stockKnown = true, ...rest } = row;
        const med = tx
          .insert(medications)
          .values({ ...rest, stockQuantity: 0, stockKnown: false, timeZone: patient?.timeZone ?? null })
          .returning()
          .get();
        const patientUid = patientUidOf(tx, med);
        enqueue(tx, patientUid, { fn: 'save_medication', args: { p_patient: patientUid, p_id: med.uid, p_data: medicationData(med) } });
        if (stockKnown) addStockAndSend(tx, med, 'COUNT', stockQuantity);
        return tx.select().from(medications).where(eq(medications.id, med.id)).get()!;
      });
    },

    /** Informar `stockQuantity` registra uma nova contagem, mas só se o valor mudou. */
    update(id: number, input: Partial<Omit<MedicationInput, 'profileId'>>): MedicationRow {
      const current = getOrThrow(id);
      const merged = { ...current, ...toRow(input) } as MedicationRow;
      assertValidMedication(merged, toMedicationPlan(merged));
      const { stockQuantity, stockKnown: _known, ...rest } = toRow(input);
      return db.transaction((t) => {
        const tx = t as unknown as AppDatabase;
        if (Object.keys(rest).length) change(tx, current, rest);
        if (stockQuantity != null && (!current.stockKnown || stockQuantity !== current.stockQuantity)) {
          addStockAndSend(tx, current, 'COUNT', stockQuantity);
        }
        return tx.select().from(medications).where(eq(medications.id, id)).get()!;
      });
    },

    /** Encerra o tratamento: some das listas e dos lembretes, mas o histórico fica guardado. */
    archive(id: number, endedOn: LocalDate): void {
      const med = getOrThrow(id);
      db.transaction((tx) => change(tx as unknown as AppDatabase, med, { archived: true, endedOn }));
    },

    /** Volta a tomar um remédio encerrado. */
    unarchive(id: number): void {
      const med = getOrThrow(id);
      db.transaction((tx) => change(tx as unknown as AppDatabase, med, { archived: false, endedOn: null }));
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
      db.transaction((t) => {
        const tx = t as unknown as AppDatabase;
        const med = tx.select().from(medications).where(eq(medications.id, id)).get();
        if (!med) return;
        enqueue(tx, patientUidOf(tx, med), { fn: 'delete_medication', args: { p_id: med.uid } });
        tx.delete(medications).where(eq(medications.id, id)).run();
      });
    },

    /**
     * Compra registrada: soma ao estoque e passa a considerá-lo conhecido (US-26).
     * Se o estoque nunca foi informado, a conta parte de zero.
     */
    addStock(id: number, quantity: number): MedicationRow {
      if (!(Number.isFinite(quantity) && quantity > 0)) throw new Error('Informe uma quantidade maior que zero');
      const med = getOrThrow(id);
      return db.transaction((tx) => {
        addStockAndSend(tx as unknown as AppDatabase, med, 'PURCHASE', quantity);
        return tx.select().from(medications).where(eq(medications.id, id)).get()!;
      });
    },
  };
}

export type MedicationRepository = ReturnType<typeof createMedicationRepository>;
