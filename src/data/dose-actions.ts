import { eq } from 'drizzle-orm';

import { db, repositories } from '@/db/client';
import { doseOwner } from '@/db/mappers';
import { medications, type DoseLogRow } from '@/db/schema';
import { indexDoses } from '@/domain/dose-identity';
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

/** `recorded`: gravou. `alreadyRecorded`: a dose já tinha registro (de qualquer pessoa) e nada mudou. */
export type RecordResult = 'recorded' | 'alreadyRecorded';

export interface RecordOptions {
  /**
   * Substituir um registro existente. Só depois de a pessoa confirmar, vendo quem registrou e quando:
   * por padrão, nunca se grava por cima (A1).
   */
  replace?: boolean;
}

/** Janela larga: a mesma dose pode ter outro instante se o fuso do paciente mudou (ver `isSameDose`). */
const SEARCH_WINDOW_MS = 2 * 86_400_000;

/** O registro desta dose, se existir. Leitura direta do banco: a lista da tela pode estar atrasada. */
export function existingRecord(medicationId: number, scheduledAt: Date): DoseLogRow | undefined {
  const med = db.select().from(medications).where(eq(medications.id, medicationId)).get();
  if (!med) throw new Error('Medicamento não encontrado');
  const rows = repositories.doseLogs.between(
    new Date(scheduledAt.getTime() - SEARCH_WINDOW_MS),
    new Date(scheduledAt.getTime() + SEARCH_WINDOW_MS),
    medicationId,
  );
  return indexDoses(rows)(doseOwner(med), scheduledAt);
}

export function takeDose(
  medicationId: number,
  scheduledAt: Date,
  takenAt: Date = new Date(),
  { replace = false }: RecordOptions = {},
): RecordResult {
  // Conferir e gravar acontecem sem pausa no meio (o banco é síncrono): nada entra entre os dois.
  if (!replace && existingRecord(medicationId, scheduledAt)) {
    resolved(medicationId, scheduledAt);
    return 'alreadyRecorded';
  }
  repositories.doseLogs.record(medicationId, scheduledAt, 'TAKEN', new Date(), {
    takenAt,
    recordedByProfileId: author(),
  });
  resolved(medicationId, scheduledAt);
  return 'recorded';
}

export function snoozeDose(medicationId: number, scheduledAt: Date, minutes: number) {
  repositories.doseLogs.snooze(medicationId, scheduledAt, new Date(Date.now() + minutes * 60_000));
  resolved(medicationId, scheduledAt);
}

export function skipDose(medicationId: number, scheduledAt: Date, note: string | null, { replace = false }: RecordOptions = {}): RecordResult {
  if (!replace && existingRecord(medicationId, scheduledAt)) {
    resolved(medicationId, scheduledAt);
    return 'alreadyRecorded';
  }
  repositories.doseLogs.record(medicationId, scheduledAt, 'SKIPPED', new Date(), { note, recordedByProfileId: author() });
  resolved(medicationId, scheduledAt);
  return 'recorded';
}

export function undoDose(medicationId: number, scheduledAt: Date) {
  repositories.doseLogs.undo(medicationId, scheduledAt);
}

/**
 * "Tomei em outro horário" (A5): a pessoa digita só a hora. Vale o instante com essa hora
 * mais perto do horário previsto (no dia anterior, no mesmo ou no seguinte; sempre a menos de 12 h dele).
 * Ex.: prevista 23:00, "00:30" → 00:30 do dia seguinte; prevista 00:00, "23:50" → 23:50 da véspera.
 * `null` quando esse instante ainda não chegou: nunca registra no futuro.
 */
export function chooseTakenAt(scheduledAt: Date, hours: number, minutes: number, now: Date): Date | null {
  const y = scheduledAt.getFullYear();
  const m = scheduledAt.getMonth();
  const d = scheduledAt.getDate();
  const distance = (c: Date) => Math.abs(c.getTime() - scheduledAt.getTime());
  const nearest = [-1, 0, 1]
    .map((offset) => new Date(y, m, d + offset, hours, minutes))
    .reduce((best, c) => (distance(c) < distance(best) ? c : best));
  return nearest.getTime() <= now.getTime() ? nearest : null;
}
