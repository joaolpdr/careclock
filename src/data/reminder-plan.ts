import { generateDoseTimes } from '@/domain/schedule';
import { doseOwner, toMedicationPlan } from '@/db/mappers';
import type { MedicationRow } from '@/db/schema';
import { indexDoses } from '@/domain/dose-identity';

import type { DoseRecord } from './dose-records';

export interface PlannedReminder {
  /** Estável por dose: reagendar a mesma dose substitui a anterior. */
  id: string;
  /** Quando notificar (horário previsto, ou o fim do adiamento). */
  at: Date;
  medicationId: number;
  scheduledAt: Date;
}

/**
 * O iOS guarda no máximo 64 notificações pendentes por app: 52 para doses,
 * 8 para alertas (`MAX_PENDING_ALERTS`) e 4 de folga.
 */
export const MAX_PENDING_REMINDERS = 52;
export const REMINDER_HORIZON_HOURS = 72;

export function reminderId(medicationId: number, scheduledAt: Date): string {
  return `dose-${medicationId}-${scheduledAt.getTime()}`;
}

/**
 * Próximos lembretes a agendar (RF-13): doses futuras ainda sem registro e doses adiadas.
 * Doses tomadas ou puladas não notificam. A janela é curta e é refeita sempre que
 * remédios ou registros mudam e quando o app abre.
 */
export function planReminders(
  meds: MedicationRow[],
  logs: DoseRecord[],
  now: Date,
  { horizonHours = REMINDER_HORIZON_HOURS, max = MAX_PENDING_REMINDERS } = {},
): PlannedReminder[] {
  const until = new Date(now.getTime() + horizonHours * 3_600_000);
  const findRecord = indexDoses(logs);
  const active = new Map(meds.filter((m) => !m.archived).map((m) => [m.id, m]));
  const planned = new Map<string, PlannedReminder>();

  for (const med of active.values()) {
    for (const scheduledAt of generateDoseTimes(toMedicationPlan(med), now, until)) {
      const id = reminderId(med.id, scheduledAt);
      const log = findRecord(doseOwner(med), scheduledAt);
      if (log && log.status !== 'SNOOZED') continue;
      const at = log?.snoozedUntil ?? scheduledAt;
      if (at > now) planned.set(id, { id, at, medicationId: med.id, scheduledAt });
    }
  }
  // Adiamentos de doses que já passaram do horário previsto.
  for (const log of logs) {
    if (log.status !== 'SNOOZED' || !log.snoozedUntil || log.snoozedUntil <= now || !active.has(log.medicationId)) continue;
    const id = reminderId(log.medicationId, log.scheduledAt);
    planned.set(id, { id, at: log.snoozedUntil, medicationId: log.medicationId, scheduledAt: log.scheduledAt });
  }

  return [...planned.values()].sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, max);
}
