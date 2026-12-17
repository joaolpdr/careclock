import { doseOwner, toMedicationPlan } from '@/db/mappers';
import type { MedicationRow, SyncEventRow } from '@/db/schema';
import { addDays, daysBetween, startOfDay, toLocalDate } from '@/domain/dates';
import { indexDoses } from '@/domain/dose-identity';
import { doseState } from '@/domain/dose-state';
import { requiresPrescription } from '@/domain/prescription';
import { generateDoseTimes, treatmentEndsAt } from '@/domain/schedule';
import type { LocalDate } from '@/domain/types';

import type { DoseRecord } from './dose-records';
import type { MedicationView } from './medication-view';

/** Tratamento temporário entra na central nos últimos 5 dias, contando o de hoje. */
export const TREATMENT_ENDING_DAYS = 5;

interface BaseAlert {
  id: string;
  view: MedicationView;
}
export interface PrescriptionAlert extends BaseAlert {
  kind: 'prescription';
  expired: boolean;
  expiresOn: LocalDate;
  /** Negativo quando já venceu. */
  daysLeft: number;
}
export interface StockAlert extends BaseAlert {
  kind: 'stock';
  empty: boolean;
  daysLeft: number;
}
export interface DoseAlert extends BaseAlert {
  kind: 'dose';
  scheduledAt: Date;
  /** `late`: ainda dá para registrar hoje. `missed`: o dia acabou sem registro. */
  status: 'late' | 'missed';
  /** Prevista para hoje: já aparece na lista da tela Hoje. */
  isToday: boolean;
  minutesPastDue: number;
}
export interface IncompleteAlert extends BaseAlert {
  kind: 'incomplete';
  missingPrescription: boolean;
  missingStock: boolean;
}
export interface TreatmentAlert extends BaseAlert {
  kind: 'treatment';
  lastDay: LocalDate;
  daysLeft: number;
}

export type CareAlert = PrescriptionAlert | StockAlert | DoseAlert | IncompleteAlert | TreatmentAlert;

export interface CareAlerts {
  prescriptions: PrescriptionAlert[];
  stock: StockAlert[];
  doses: DoseAlert[];
  incomplete: IncompleteAlert[];
  treatments: TreatmentAlert[];
  /** Avisos da sincronização (`sync_events`): recusas, dose já registrada, conflitos, acesso perdido… */
  sync: SyncEventRow[];
  total: number;
}

export function treatmentFinished(med: MedicationRow, now: Date): boolean {
  const endsAt = treatmentEndsAt(toMedicationPlan(med));
  return endsAt !== null && endsAt <= now;
}

/**
 * A receita só importa enquanto ainda for preciso comprar: remédio isento não usa,
 * e um tratamento temporário com estoque até o fim não depende mais dela.
 */
export function renewalMatters({ med, forecast }: MedicationView): boolean {
  if (!requiresPrescription(med.prescriptionType)) return false;
  return med.treatmentType === 'CONTINUOUS' || forecast?.status !== 'SUFFICIENT_UNTIL_END';
}

/** Dia da última dose de um tratamento temporário. */
function lastDoseDay(med: MedicationRow): LocalDate | null {
  const plan = toMedicationPlan(med);
  const endsAt = treatmentEndsAt(plan);
  if (!endsAt) return null;
  const last = generateDoseTimes(plan, addDays(endsAt, -8), endsAt).at(-1);
  return toLocalDate(last ?? new Date(endsAt.getTime() - 1));
}

const byName = (a: BaseAlert, b: BaseAlert) => a.view.med.name.localeCompare(b.view.med.name) || a.view.med.id - b.view.med.id;

/**
 * Tudo o que precisa de uma ação de quem cuida (US-22, US-25, RF-32), do mais ao menos urgente em cada grupo.
 * `logs` deve cobrir desde o início de ontem.
 */
export function buildAlerts(views: MedicationView[], logs: DoseRecord[], now: Date, toleranceMinutes: number): CareAlerts {
  const today = toLocalDate(now);
  const todayStart = startOfDay(now);
  const yesterdayStart = addDays(todayStart, -1);
  const findRecord = indexDoses(logs);

  const prescriptions: PrescriptionAlert[] = [];
  const stock: StockAlert[] = [];
  const doses: DoseAlert[] = [];
  const incomplete: IncompleteAlert[] = [];
  const treatments: TreatmentAlert[] = [];

  for (const view of views) {
    const { med, renewal, forecast } = view;
    if (med.archived || treatmentFinished(med, now)) continue;

    if (renewal && renewal.status !== 'VALID' && renewalMatters(view)) {
      prescriptions.push({
        kind: 'prescription',
        id: `prescription-${med.id}`,
        view,
        expired: renewal.status === 'EXPIRED',
        expiresOn: renewal.expiresOn,
        daysLeft: renewal.daysUntilExpiry,
      });
    }

    if (forecast?.status === 'EMPTY' || forecast?.status === 'LOW') {
      const empty = forecast.status === 'EMPTY';
      stock.push({ kind: 'stock', id: `stock-${med.id}`, view, empty, daysLeft: empty ? 0 : (forecast.daysRemaining ?? 0) });
    }

    // Antes do cadastro ninguém podia registrar: essas doses não são esquecimento.
    const since = med.createdAt > yesterdayStart ? med.createdAt : yesterdayStart;
    for (const scheduledAt of generateDoseTimes(toMedicationPlan(med), since, now)) {
      const key = `${med.id}-${scheduledAt.getTime()}`;
      const info = doseState(scheduledAt, findRecord(doseOwner(med), scheduledAt), now, toleranceMinutes);
      if (info.state !== 'LATE' && info.state !== 'MISSED') continue;
      doses.push({
        kind: 'dose',
        id: `dose-${key}`,
        view,
        scheduledAt,
        status: info.state === 'LATE' ? 'late' : 'missed',
        isToday: scheduledAt >= todayStart,
        minutesPastDue: info.minutesPastDue,
      });
    }

    if (view.missingPrescription || view.missingStock) {
      incomplete.push({
        kind: 'incomplete',
        id: `incomplete-${med.id}`,
        view,
        missingPrescription: view.missingPrescription,
        missingStock: view.missingStock,
      });
    }

    const lastDay = lastDoseDay(med);
    const daysLeft = lastDay ? daysBetween(today, lastDay) : -1;
    if (lastDay && daysLeft >= 0 && daysLeft < TREATMENT_ENDING_DAYS) {
      treatments.push({ kind: 'treatment', id: `treatment-${med.id}`, view, lastDay, daysLeft });
    }
  }

  prescriptions.sort((a, b) => a.daysLeft - b.daysLeft || byName(a, b));
  stock.sort((a, b) => Number(b.empty) - Number(a.empty) || a.daysLeft - b.daysLeft || byName(a, b));
  // As de hoje ainda podem ser tomadas, então vêm antes das esquecidas.
  doses.sort(
    (a, b) => Number(b.status === 'late') - Number(a.status === 'late') || a.scheduledAt.getTime() - b.scheduledAt.getTime() || byName(a, b),
  );
  incomplete.sort(byName);
  treatments.sort((a, b) => a.daysLeft - b.daysLeft || byName(a, b));

  return {
    prescriptions,
    stock,
    doses,
    incomplete,
    treatments,
    sync: [],
    total: prescriptions.length + stock.length + doses.length + incomplete.length + treatments.length,
  };
}

/** Quantos alertas a tela Hoje anuncia: as doses de hoje já estão na lista dela. */
export function countBeyondToday(alerts: CareAlerts): number {
  return alerts.total - alerts.doses.filter((d) => d.isToday).length;
}
