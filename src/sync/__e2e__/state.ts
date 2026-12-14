import { eq } from 'drizzle-orm';

import { doseConflicts, doseLogs, medications, members, outbox, prescriptions, profiles, stockMovements, syncPatients } from '@/db/schema';

import type { Phone } from './phone';
import { readServer } from './server';

const ms = (value: string | Date | null | undefined) => (value == null ? null : new Date(value).getTime());
const num = (value: number | string | null | undefined) => (value == null ? null : Number(value));
const byKey = (a: [string, unknown], b: [string, unknown]) => (a[0] < b[0] ? -1 : 1);
const index = <T extends object>(rows: T[], key: (row: T) => string) => Object.fromEntries(rows.map((r) => [key(r), r] as [string, T]).sort(byKey));

interface Movement {
  uid: string;
  medication: string;
  kind: string;
  amount: number;
  clock: number;
}

/**
 * Regra do estoque, reescrita de propósito em vez de importada do app: em ordem de `clock` (e `uid`), contagem fixa o valor,
 * compra soma, dose só conta depois de o estoque ser conhecido, e nunca fica negativo.
 */
export function expectedStock(movements: Movement[], medication: string) {
  let quantity = 0;
  let known = false;
  const mine = movements.filter((m) => m.medication === medication).sort((a, b) => a.clock - b.clock || (a.uid < b.uid ? -1 : 1));
  for (const m of mine) {
    if (m.kind === 'COUNT') quantity = m.amount;
    else if (m.kind === 'PURCHASE') quantity += m.amount;
    else if (known) quantity = Math.max(0, quantity + m.amount);
    known ||= m.kind !== 'DOSE';
  }
  return { quantity: Math.round(quantity * 1e6) / 1e6, known };
}

/** O paciente inteiro como está no servidor, sem nada que só exista lá. Nulo se ele não existe. */
export function serverState(patientUid: string) {
  const s = readServer(patientUid);
  if (!s) return null;
  const movements = s.stock_movements.map((m) => ({ uid: m.id, medication: m.medication_id, kind: m.kind, amount: Number(m.amount), clock: Number(m.clock), version: m.version }));
  return {
    patient: {
      name: s.patient.name,
      relationship: s.patient.relationship,
      birthDate: s.patient.birth_date,
      color: s.patient.color,
      timeZone: s.patient.time_zone,
      cursor: s.patient.version,
    },
    members: index(
      s.members.map((m) => ({ uid: m.id, role: m.role, displayName: m.display_name, removedAt: ms(m.removed_at) })),
      (m) => m.uid,
    ),
    medications: index(
      s.medications.map((m) => ({
        uid: m.id,
        name: m.name,
        activeIngredient: m.active_ingredient,
        catalogId: m.catalog_id,
        strength: m.strength,
        unit: m.unit,
        treatmentType: m.treatment_type,
        prescriptionType: m.prescription_type,
        startsAt: ms(m.starts_at),
        durationDays: m.duration_days,
        scheduleKind: m.schedule_kind,
        scheduleTimes: m.schedule_times,
        intervalHours: num(m.interval_hours),
        doseAmount: Number(m.dose_amount),
        unitsPerPackage: num(m.units_per_package),
        lowStockLeadDays: m.low_stock_lead_days,
        renewalLeadDays: m.renewal_lead_days,
        instructions: m.instructions,
        archived: m.archived,
        endedOn: m.ended_on,
        timeZone: s.patient.time_zone,
        stock: expectedStock(movements, m.id),
        version: m.version,
      })),
      (m) => m.uid,
    ),
    prescriptions: index(
      s.prescriptions.map((p) => ({
        uid: p.id,
        medication: p.medication_id,
        issuedOn: p.issued_on,
        validityDays: p.validity_days,
        prescriber: p.prescriber,
        photoPath: p.photo_path,
        version: p.version,
      })),
      (p) => p.uid,
    ),
    doses: index(
      s.dose_records.map((d) => ({
        uid: d.id,
        medication: d.medication_id,
        doseKey: d.dose_key,
        scheduledAt: ms(d.scheduled_at),
        status: d.status,
        amount: Number(d.amount),
        takenAt: ms(d.taken_at),
        note: d.note,
        recordedAt: ms(d.recorded_at),
        recordedBy: d.recorded_by,
        stockClock: num(d.stock_clock),
        version: d.version,
      })),
      (d) => d.uid,
    ),
    conflicts: index(
      s.dose_conflicts.map((c) => ({
        uid: c.id,
        medication: c.medication_id,
        dose: c.dose_record_id,
        status: c.status,
        amount: Number(c.amount),
        takenAt: ms(c.taken_at),
        note: c.note,
        recordedAt: ms(c.recorded_at),
        recordedBy: c.recorded_by,
        resolution: c.resolution,
        replaced: c.replaced,
        resolvedBy: c.resolved_by,
        resolvedAt: ms(c.resolved_at),
      })),
      (c) => c.uid,
    ),
    movements: index(movements, (m) => m.uid),
  };
}

export type CanonicalState = NonNullable<ReturnType<typeof serverState>>;

/** O mesmo paciente como está num celular, no mesmo formato. Nulo se ele não está ali. */
export function phoneState(phone: Phone, patientUid: string): CanonicalState | null {
  const { db } = phone;
  const patient = db.select().from(profiles).where(eq(profiles.uid, patientUid)).get();
  if (!patient) return null;
  const meds = db.select().from(medications).where(eq(medications.profileId, patient.id)).all();
  const uidOf = new Map(meds.map((m) => [m.id, m.uid]));
  const mine = <T extends { medicationId: number }>(rows: T[]) => rows.filter((r) => uidOf.has(r.medicationId));
  const movements = mine(db.select().from(stockMovements).all()).map((m) => ({
    uid: m.uid,
    medication: uidOf.get(m.medicationId)!,
    kind: m.kind,
    amount: m.amount,
    clock: m.clock,
    version: m.version as number,
  }));
  return {
    patient: {
      name: patient.name,
      relationship: patient.relationship,
      birthDate: patient.birthDate,
      color: patient.color,
      timeZone: patient.timeZone as string,
      cursor: db.select().from(syncPatients).where(eq(syncPatients.patientUid, patientUid)).get()?.cursor ?? -1,
    },
    members: index(
      db
        .select()
        .from(members)
        .where(eq(members.profileId, patient.id))
        .all()
        .map((m) => ({ uid: m.uid, role: m.role, displayName: m.displayName, removedAt: ms(m.removedAt) })),
      (m) => m.uid,
    ),
    medications: index(
      meds.map((m) => ({
        uid: m.uid,
        name: m.name,
        activeIngredient: m.activeIngredient,
        catalogId: m.catalogId,
        strength: m.strength,
        unit: m.unit as string,
        treatmentType: m.treatmentType as string,
        prescriptionType: m.prescriptionType as string,
        startsAt: ms(m.startsAt),
        durationDays: m.durationDays,
        scheduleKind: m.scheduleKind as string,
        scheduleTimes: m.scheduleTimes,
        intervalHours: m.intervalHours,
        doseAmount: m.doseAmount,
        unitsPerPackage: m.unitsPerPackage,
        lowStockLeadDays: m.lowStockLeadDays,
        renewalLeadDays: m.renewalLeadDays,
        instructions: m.instructions,
        archived: m.archived,
        endedOn: m.endedOn,
        timeZone: m.timeZone as string,
        // O valor que a tela mostra, guardado no remédio, e não a soma refeita aqui.
        stock: { quantity: m.stockQuantity, known: m.stockKnown },
        version: m.version as number,
      })),
      (m) => m.uid,
    ),
    prescriptions: index(
      mine(db.select().from(prescriptions).all()).map((p) => ({
        uid: p.uid,
        medication: uidOf.get(p.medicationId)!,
        issuedOn: p.issuedOn,
        validityDays: p.validityDays,
        prescriber: p.prescriber,
        photoPath: p.photoPath,
        version: p.version as number,
      })),
      (p) => p.uid,
    ),
    doses: index(
      mine(db.select().from(doseLogs).all()).map((d) => ({
        uid: d.uid,
        medication: uidOf.get(d.medicationId)!,
        doseKey: d.doseKey,
        scheduledAt: ms(d.scheduledAt),
        status: d.status,
        amount: d.amount,
        takenAt: ms(d.takenAt),
        note: d.note,
        recordedAt: ms(d.recordedAt),
        recordedBy: d.recordedByMember as string,
        stockClock: d.stockClock,
        version: d.version as number,
      })),
      (d) => d.uid,
    ),
    conflicts: index(
      mine(db.select().from(doseConflicts).all()).map((c) => ({
        uid: c.uid,
        medication: uidOf.get(c.medicationId)!,
        dose: c.doseLogUid,
        status: c.status,
        amount: c.amount,
        takenAt: ms(c.takenAt),
        note: c.note,
        recordedAt: ms(c.recordedAt),
        recordedBy: c.recordedByMember,
        resolution: c.resolution,
        replaced: c.replaced,
        resolvedBy: c.resolvedByMember,
        resolvedAt: ms(c.resolvedAt),
      })),
      (c) => c.uid,
    ),
    movements: index(movements, (m) => m.uid),
  };
}

/** Operações deste paciente que ainda não foram confirmadas. */
export const pending = (phone: Phone, patientUid: string) => phone.db.select().from(outbox).where(eq(outbox.patientUid, patientUid)).all();
