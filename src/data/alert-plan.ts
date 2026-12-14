import { toMedicationPlan } from '@/db/mappers';
import type { MedicationRow } from '@/db/schema';
import { daysBetween, parseLocalDate, toLocalDate } from '@/domain/dates';
import { treatmentEndsAt } from '@/domain/schedule';
import type { LocalDate } from '@/domain/types';

import { renewalMatters, treatmentFinished } from './alerts';
import type { MedicationView } from './medication-view';

/** Parte das 64 notificações pendentes do iOS reservada aos alertas (o resto é das doses). */
export const MAX_PENDING_ALERTS = 8;
export const ALERT_HOUR = 9;

export type AlertReason = 'renewal' | 'expired' | 'stock';

export interface PlannedAlert {
  /** Estável por remédio e motivo: um de cada por vez. */
  id: string;
  at: Date;
  reason: AlertReason;
  medicationId: number;
  /** Dias que faltam no dia em que a notificação chega. */
  daysLeft: number;
}

export function alertId(medicationId: number, reason: AlertReason): string {
  return `alert-${reason}-${medicationId}`;
}

function alertTime(day: LocalDate): Date {
  const at = parseLocalDate(day);
  at.setHours(ALERT_HOUR);
  return at;
}

/**
 * Avisos de receita e de estoque a agendar (RF-20, RF-21), às 9h do dia do alerta e do vencimento.
 * O que já passou não notifica depois: continua na central de alertas.
 */
export function planAlerts(views: MedicationView[], now: Date, { max = MAX_PENDING_ALERTS } = {}): PlannedAlert[] {
  const planned: PlannedAlert[] = [];

  const add = (med: MedicationRow, reason: AlertReason, day: LocalDate, daysLeft: number) => {
    const at = alertTime(day);
    const endsAt = treatmentEndsAt(toMedicationPlan(med));
    if (at <= now || (endsAt && at >= endsAt)) return;
    planned.push({ id: alertId(med.id, reason), at, reason, medicationId: med.id, daysLeft });
  };

  for (const view of views) {
    const { med, renewal, forecast } = view;
    if (med.archived || treatmentFinished(med, now)) continue;
    if (renewal && renewalMatters(view)) {
      const daysLeft = daysBetween(renewal.alertOn, renewal.expiresOn);
      // Sem antecedência, o aviso do vencimento já basta.
      if (daysLeft > 0) add(med, 'renewal', renewal.alertOn, daysLeft);
      add(med, 'expired', renewal.expiresOn, 0);
    }
    if (forecast?.lowStockAlertOn && forecast.runsOutAt && forecast.status !== 'EMPTY') {
      add(med, 'stock', forecast.lowStockAlertOn, daysBetween(forecast.lowStockAlertOn, toLocalDate(forecast.runsOutAt)));
    }
  }

  return planned.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id)).slice(0, max);
}
