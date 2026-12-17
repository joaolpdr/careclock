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
 * 1 para o aviso "abra o app" (`CONTINUE_NOTICE_ID`), 8 para alertas (`MAX_PENDING_ALERTS`) e 3 de folga.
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

/** Aviso final, sem nome de remédio: some sozinho quando o app abre e refaz o plano. */
export const CONTINUE_NOTICE_ID = 'continue-reminders';
/** Quanto depois do último lembrete planejado o aviso "abra o app" toca. */
export const CONTINUE_NOTICE_DELAY_MINUTES = 1;
const CONTINUE_LOOKAHEAD_DAYS = 7;

/**
 * Quando avisar "Abra o CareClock para continuar recebendo os lembretes" (A4), ou `null` se não precisa.
 * Precisa sempre que existe dose sem registro depois do último lembrete planejado: o plano é curto
 * (72 h ou 52 avisos) e só é refeito com o app aberto. O aviso toca logo depois do último lembrete;
 * sem nenhum lembrete no plano, na hora da primeira dose que ficou de fora.
 */
export function planContinueNotice(meds: MedicationRow[], logs: DoseRecord[], plan: PlannedReminder[], now: Date): Date | null {
  const findRecord = indexDoses(logs);
  const planned = new Set(plan.map((r) => r.id));
  const last = plan.reduce<Date | null>((acc, r) => (!acc || r.at > acc ? r.at : acc), null);
  const from = last ?? now;
  const until = new Date(from.getTime() + CONTINUE_LOOKAHEAD_DAYS * 86_400_000);

  let firstMissing: Date | null = null;
  for (const med of meds) {
    if (med.archived) continue;
    for (const scheduledAt of generateDoseTimes(toMedicationPlan(med), from, until)) {
      if (scheduledAt <= now || planned.has(reminderId(med.id, scheduledAt))) continue;
      const log = findRecord(doseOwner(med), scheduledAt);
      if (log && log.status !== 'SNOOZED') continue;
      if (!firstMissing || scheduledAt < firstMissing) firstMissing = scheduledAt;
      break;
    }
  }
  if (!firstMissing) return null;
  return last ? new Date(last.getTime() + CONTINUE_NOTICE_DELAY_MINUTES * 60_000) : firstMissing;
}

/** Notificação de dose que está na central (ou agendada), pelo que ela carrega nos dados. */
export interface ShownReminder {
  identifier: string;
  medicationId: number;
  scheduledAt: Date;
}

/**
 * Quais avisos de dose já não fazem sentido na central: a dose ganhou registro (tomada ou pulada),
 * aqui ou em outro celular (A1). Remédio desconhecido fica: pode ser só a lista ainda carregando.
 */
export function resolvedReminderIds(shown: ShownReminder[], meds: MedicationRow[], logs: DoseRecord[]): string[] {
  const findRecord = indexDoses(logs);
  const byId = new Map(meds.map((m) => [m.id, m]));
  return shown
    .filter((n) => {
      const med = byId.get(n.medicationId);
      if (!med) return false;
      const log = findRecord(doseOwner(med), n.scheduledAt);
      return log?.status === 'TAKEN' || log?.status === 'SKIPPED';
    })
    .map((n) => n.identifier);
}
