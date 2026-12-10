import { parseLocalTime } from './dates';
import type { LocalTime, Schedule } from './types';

const HOUR_MS = 60 * 60 * 1000;

function atTime(day: Date, time: LocalTime): Date {
  const { hours, minutes } = parseLocalTime(time);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes);
}

/**
 * Padrão inteligente do cadastro (auditoria, correção #1): a 1ª dose é a próxima que ainda vai acontecer.
 * - Horários fixos: o próximo horário de hoje; se todos já passaram, o primeiro de amanhã.
 * - Intervalo: a partir do horário de referência de hoje, avança de X em X horas até chegar no futuro.
 * Assim o app não cria doses "atrasadas" que aconteceram antes do cadastro.
 */
export function firstDoseAt(schedule: Schedule, now: Date, referenceTime?: LocalTime): Date {
  if (schedule.kind === 'FIXED_TIMES') {
    if (!schedule.times.length) throw new Error('Informe ao menos um horário');
    const sorted = [...schedule.times].sort();
    const today = sorted.map((t) => atTime(now, t)).find((d) => d >= now);
    if (today) return today;
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return atTime(tomorrow, sorted[0]);
  }
  if (!(schedule.intervalHours > 0)) throw new Error('Intervalo inválido');
  if (!referenceTime) throw new Error('Informe o horário da 1ª dose');
  let candidate = atTime(now, referenceTime);
  const step = schedule.intervalHours * HOUR_MS;
  while (candidate < now) candidate = new Date(candidate.getTime() + step);
  return candidate;
}
