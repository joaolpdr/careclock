import { asc, eq } from 'drizzle-orm';

import { doseLogs, medications, prescriptions, profiles, stockMovements, syncPatients, type MedicationRow } from '@/db/schema';
import { addStockMovement } from '@/db/stock';
import type { AppDatabase } from '@/db/types';
import { doseKey } from '@/domain/dose-identity';
import { foldStock, type StockMovement } from '@/domain/stock-ledger';

import { enqueueAll, syncStateOf } from './outbox';
import { assertAccepted, doseOperation, medicationData, movementOperation, patientData, prescriptionOperation, prescriptionPhotoPath, text } from './to-wire';
import type { Operation } from './types';

/** Passa a sincronizar um paciente deste aparelho e põe na fila tudo o que já existe dele. Repetir não faz nada. */
export function startSync(db: AppDatabase, profileId: number, displayName: string, deviceTimeZone: string): void {
  db.transaction((t) => {
    const tx = t as unknown as AppDatabase;
    const profile = tx.select().from(profiles).where(eq(profiles.id, profileId)).get();
    if (!profile) throw new Error('Perfil não encontrado');
    if (syncStateOf(tx, profile.uid)) return;

    // Alguns aparelhos Android chamam o UTC de "GMT", que o servidor não aceita.
    const timeZone = profile.timeZone ?? (deviceTimeZone === 'GMT' ? 'UTC' : deviceTimeZone);
    tx.update(profiles).set({ timeZone }).where(eq(profiles.id, profileId)).run();
    tx.update(medications).set({ timeZone }).where(eq(medications.profileId, profileId)).run();
    tx.insert(syncPatients).values({ patientUid: profile.uid, role: 'PRINCIPAL' }).run();

    enqueueAll(tx, profile.uid, [{
      fn: 'create_patient',
      args: {
        p_id: profile.uid,
        p_display_name: text(displayName)?.trim() ?? '',
        p_data: patientData({ ...profile, timeZone }),
        ...(profile.isOwner ? { p_is_self: true as const } : {}),
      },
    }]);
    const meds = tx.select().from(medications).where(eq(medications.profileId, profileId)).orderBy(asc(medications.id)).all();
    enqueueAll(tx, profile.uid, [
      ...meds.map((med) => named(med, saveOperation(profile.uid, med))),
      ...meds.flatMap((med) => prescriptionsOf(tx, profile.uid, med).map((op) => named(med, op))),
      ...meds.flatMap((med) => stockAndDosesOf(tx, med, timeZone).map((op) => named(med, op))),
    ]);
  });
}

function saveOperation(patientUid: string, med: MedicationRow): Operation {
  return { fn: 'save_medication', args: { p_patient: patientUid, p_id: med.uid, p_data: medicationData(med) } };
}

/** O erro precisa dizer em qual remédio está o dado a corrigir. */
function named(med: MedicationRow, operation: Operation): Operation {
  try {
    assertAccepted(operation);
  } catch (e) {
    throw new Error(`${med.name.slice(0, 60)}: ${(e as Error).message}`);
  }
  return operation;
}

function prescriptionsOf(tx: AppDatabase, patientUid: string, med: MedicationRow): Operation[] {
  const rows = tx.select().from(prescriptions).where(eq(prescriptions.medicationId, med.id)).orderBy(asc(prescriptions.id)).all();
  return rows.map((row) => {
    const photoPath = row.photoUri ? prescriptionPhotoPath(patientUid, row.uid) : null;
    tx.update(prescriptions).set({ photoPath }).where(eq(prescriptions.id, row.id)).run();
    return prescriptionOperation({ ...row, photoPath }, med.uid);
  });
}

function stockAndDosesOf(tx: AppDatabase, med: MedicationRow, timeZone: string): Operation[] {
  const movements = tx.select().from(stockMovements).where(eq(stockMovements.medicationId, med.id)).orderBy(asc(stockMovements.clock)).all();
  const logs = tx.select().from(doseLogs).where(eq(doseLogs.medicationId, med.id)).orderBy(asc(doseLogs.id)).all();
  const sent: StockMovement[] = [];
  const operations: Operation[] = [];

  for (const { uid, kind, amount, clock } of movements) {
    if (kind === 'DOSE') continue;
    sent.push({ uid, kind, amount, clock });
    operations.push(movementOperation({ uid, kind, amount, clock }, med.uid));
  }

  // Dois registros antigos que o servidor considera a mesma dose: o segundo vira conflito e não desconta nada.
  const seen = new Set<string | number>();
  for (const log of logs) {
    const operation = doseOperation(log, med.uid, true);
    operations.push(operation);
    const key = doseKey({ kind: med.scheduleKind }, log.scheduledAt, timeZone);
    const repeated = seen.has(key) || seen.has(log.scheduledAt.getTime());
    if (repeated) continue;
    seen.add(key).add(log.scheduledAt.getTime());
    if (operation.fn === 'record_dose' && operation.args.p_movement_id) {
      sent.push({ uid: operation.args.p_movement_id, kind: 'DOSE', amount: -log.amount, clock: operation.args.p_clock! });
    }
  }

  // Registros antigos não têm movimento próprio e os estornos soltos não sobem: a contagem acerta a diferença.
  const { known, quantity } = foldStock(sent);
  if (med.stockKnown && !(known && quantity === med.stockQuantity)) {
    const count = addStockMovement(tx, med.id, 'COUNT', med.stockQuantity);
    operations.push(movementOperation({ ...count, kind: 'COUNT', amount: med.stockQuantity }, med.uid));
  }
  return operations;
}
