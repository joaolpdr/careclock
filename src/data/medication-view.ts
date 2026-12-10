import { toLocalDate } from '@/domain/dates';
import { prescriptionRenewal, requiresPrescription, type RenewalInfo } from '@/domain/prescription';
import { generateDoseTimes } from '@/domain/schedule';
import { stockForecast, type StockForecast } from '@/domain/stock';
import { toMedicationPlan } from '@/db/mappers';
import type { MedicationRow, PrescriptionRow, ProfileRow } from '@/db/schema';

export interface MedicationView {
  med: MedicationRow;
  profile: ProfileRow | undefined;
  prescription: PrescriptionRow | undefined;
  renewal: RenewalInfo | null;
  /** O tipo exige receita, mas nenhuma foi cadastrada (US-11: "Adicionar depois"). */
  missingPrescription: boolean;
  /** Estoque nunca informado (US-11). */
  missingStock: boolean;
  forecast: StockForecast | null;
}

export function buildMedicationView(
  med: MedicationRow,
  profilesById: Map<number, ProfileRow>,
  prescriptionsByMed: Map<number, PrescriptionRow>,
  now: Date,
): MedicationView {
  const prescription = prescriptionsByMed.get(med.id);
  const renewal = prescription
    ? prescriptionRenewal(prescription, toLocalDate(now), med.renewalLeadDays)
    : null;
  const missingStock = !med.stockKnown;
  return {
    med,
    profile: profilesById.get(med.profileId),
    prescription,
    renewal,
    missingPrescription: !prescription && requiresPrescription(med.prescriptionType),
    missingStock,
    forecast: missingStock
      ? null
      : stockForecast(toMedicationPlan(med), med.stockQuantity, now, { lowStockLeadDays: med.lowStockLeadDays }),
  };
}

/** Receita vigente de cada remédio, a partir da lista ordenada da mais recente para a mais antiga. */
export function latestPrescriptionByMedication(rows: PrescriptionRow[]): Map<number, PrescriptionRow> {
  const map = new Map<number, PrescriptionRow>();
  for (const row of rows) if (!map.has(row.medicationId)) map.set(row.medicationId, row);
  return map;
}

export interface TodayDose {
  key: string;
  at: Date;
  med: MedicationRow;
  profile: ProfileRow | undefined;
}

/** Doses de hoje de todos os remédios ativos, em ordem de horário (US-14). */
export function dosesForDay(meds: MedicationRow[], profilesById: Map<number, ProfileRow>, day: Date): TodayDose[] {
  const from = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const to = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  return meds
    .flatMap((med) =>
      generateDoseTimes(toMedicationPlan(med), from, to).map((at) => ({
        key: `${med.id}-${at.getTime()}`,
        at,
        med,
        profile: profilesById.get(med.profileId),
      })),
    )
    .sort((a, b) => a.at.getTime() - b.at.getTime() || a.med.name.localeCompare(b.med.name));
}

export type DayPeriod = 'Madrugada' | 'Manhã' | 'Tarde' | 'Noite';

export function periodOf(date: Date): DayPeriod {
  const h = date.getHours();
  return h < 5 ? 'Madrugada' : h < 12 ? 'Manhã' : h < 18 ? 'Tarde' : 'Noite';
}
