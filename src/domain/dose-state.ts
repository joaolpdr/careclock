import { startOfDay } from './dates';

/**
 * Estado de uma dose prevista, visto por quem cuida (US-17, US-18, US-19).
 * - UPCOMING: ainda não chegou a hora.
 * - DUE: chegou a hora, dentro da tolerância.
 * - LATE: passou da tolerância e ninguém registrou (RF-16).
 * - MISSED: o dia acabou sem registro ("esquecida" no histórico).
 * - TAKEN / SKIPPED / SNOOZED: registradas.
 */
export type DoseState = 'UPCOMING' | 'DUE' | 'LATE' | 'MISSED' | 'TAKEN' | 'SKIPPED' | 'SNOOZED';

export interface DoseLogLike {
  status: 'TAKEN' | 'SKIPPED' | 'SNOOZED';
  snoozedUntil?: Date | null;
}

export interface DoseStateInfo {
  state: DoseState;
  /** Horário efetivo da dose: o previsto, ou o fim do adiamento. */
  dueAt: Date;
  /** Minutos desde `dueAt` (0 quando ainda não chegou). */
  minutesPastDue: number;
}

export const DEFAULT_LATE_TOLERANCE_MINUTES = 30;

export function doseState(
  scheduledAt: Date,
  log: DoseLogLike | undefined,
  now: Date,
  toleranceMinutes: number = DEFAULT_LATE_TOLERANCE_MINUTES,
): DoseStateInfo {
  if (log?.status === 'TAKEN' || log?.status === 'SKIPPED') {
    return { state: log.status, dueAt: scheduledAt, minutesPastDue: 0 };
  }
  const dueAt = log?.status === 'SNOOZED' && log.snoozedUntil ? log.snoozedUntil : scheduledAt;
  const minutesPastDue = Math.max(0, Math.floor((now.getTime() - dueAt.getTime()) / 60_000));
  if (now < dueAt) return { state: log ? 'SNOOZED' : 'UPCOMING', dueAt, minutesPastDue: 0 };
  if (scheduledAt < startOfDay(now) && dueAt < startOfDay(now)) return { state: 'MISSED', dueAt, minutesPastDue };
  return { state: minutesPastDue < toleranceMinutes ? 'DUE' : 'LATE', dueAt, minutesPastDue };
}

/** A dose ainda pede uma ação de quem cuida. */
export function isOpen(state: DoseState): boolean {
  return state === 'UPCOMING' || state === 'DUE' || state === 'LATE' || state === 'SNOOZED';
}

export interface DaySummary {
  total: number;
  taken: number;
  late: number;
}

export function summarizeDay(states: DoseState[]): DaySummary {
  return {
    total: states.length,
    taken: states.filter((s) => s === 'TAKEN').length,
    late: states.filter((s) => s === 'LATE').length,
  };
}
