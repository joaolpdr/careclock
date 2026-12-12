import { repositories } from '@/db/client';
import { dismissReminder } from '@/notifications/reminders';

import { reminderId } from './reminder-plan';

/**
 * Registro de doses (US-16, US-17, US-20). Mesmo caminho para a tela e para a notificação.
 * Os lembretes se reajustam sozinhos: o ReminderSync observa os registros no banco.
 */
function author() {
  return repositories.profiles.getOwner()?.id ?? null;
}

function resolved(medicationId: number, scheduledAt: Date) {
  dismissReminder(reminderId(medicationId, scheduledAt));
}

export function takeDose(medicationId: number, scheduledAt: Date, takenAt: Date = new Date()) {
  repositories.doseLogs.record(medicationId, scheduledAt, 'TAKEN', new Date(), {
    takenAt,
    recordedByProfileId: author(),
  });
  resolved(medicationId, scheduledAt);
}

export function snoozeDose(medicationId: number, scheduledAt: Date, minutes: number) {
  const now = new Date();
  repositories.doseLogs.record(medicationId, scheduledAt, 'SNOOZED', now, {
    snoozedUntil: new Date(now.getTime() + minutes * 60_000),
    recordedByProfileId: author(),
  });
  resolved(medicationId, scheduledAt);
}

export function skipDose(medicationId: number, scheduledAt: Date, note: string | null) {
  repositories.doseLogs.record(medicationId, scheduledAt, 'SKIPPED', new Date(), { note, recordedByProfileId: author() });
  resolved(medicationId, scheduledAt);
}

export function undoDose(medicationId: number, scheduledAt: Date) {
  repositories.doseLogs.undo(medicationId, scheduledAt);
}
