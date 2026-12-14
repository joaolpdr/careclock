import { parseLocalTime } from './dates';
import type { LocalTime, Schedule } from './types';
import { instantAt, wallTime, type TimeZone } from './zone';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Padrão inteligente do cadastro (auditoria, correção #1): a 1ª dose é a próxima que ainda vai acontecer.
 * - Horários fixos: o próximo horário de hoje; se todos já passaram, o primeiro de amanhã.
 * - Intervalo: a partir do horário de referência de hoje, avança de X em X horas até chegar no futuro.
 * Assim o app não cria doses "atrasadas" que aconteceram antes do cadastro.
 */
export function firstDoseAt(schedule: Schedule, now: Date, referenceTime?: LocalTime, timeZone?: TimeZone): Date {
  const today = wallTime(now, timeZone);
  const at = (dayOffset: number, time: LocalTime) => {
    const { hours, minutes } = parseLocalTime(time);
    return instantAt(today.year, today.month, today.day + dayOffset, hours * 60 + minutes, timeZone);
  };
  if (schedule.kind === 'FIXED_TIMES') {
    if (!schedule.times.length) throw new Error('Informe ao menos um horário');
    const sorted = [...schedule.times].sort();
    return sorted.map((t) => at(0, t)).find((d) => d >= now) ?? at(1, sorted[0]);
  }
  if (!(schedule.intervalHours > 0)) throw new Error('Intervalo inválido');
  if (!referenceTime) throw new Error('Informe o horário da 1ª dose');
  let candidate = at(0, referenceTime);
  const step = schedule.intervalHours * HOUR_MS;
  while (candidate < now) candidate = new Date(candidate.getTime() + step);
  return candidate;
}
