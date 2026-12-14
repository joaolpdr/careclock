import { addDays, parseLocalDate } from './dates';
import type { LocalDate } from './types';

/**
 * Horário de parede num fuso IANA (ex.: "America/Sao_Paulo").
 * Sem fuso, vale o do aparelho — é o caso de todo paciente que não é compartilhado.
 */
export type TimeZone = string | null | undefined;

const MINUTE = 60_000;
const DAY = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
// A conversão do Intl é lenta e a previsão de estoque percorre centenas de dias: uma consulta por dia basta.
const offsets = new Map<string, number>();
const MAX_CACHED_OFFSETS = 5000;

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Diferença para o UTC (ms) naquele instante exato. */
function exactOffset(time: number, timeZone: string): number {
  const p: Record<string, number> = {};
  for (const { type, value } of formatter(timeZone).formatToParts(time)) p[type] = Number(value);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  return wall - Math.floor(time / 1000) * 1000;
}

function cachedOffset(time: number, timeZone: string): number {
  const key = `${timeZone}|${time}`;
  let offset = offsets.get(key);
  if (offset === undefined) {
    if (offsets.size >= MAX_CACHED_OFFSETS) offsets.clear();
    offset = exactOffset(time, timeZone);
    offsets.set(key, offset);
  }
  return offset;
}

function offsetAt(time: number, timeZone: string): number {
  const day = Math.floor(time / DAY) * DAY;
  const start = cachedOffset(day, timeZone);
  // Só no dia da troca do horário de verão os dois extremos diferem.
  return start === cachedOffset(day + DAY, timeZone) ? start : exactOffset(time, timeZone);
}

export interface WallTime {
  year: number;
  /** 0 a 11, como em Date. */
  month: number;
  day: number;
  /** Minutos desde a meia-noite. */
  minutes: number;
}

/** O que o relógio e o calendário do fuso marcam naquele instante. */
export function wallTime(instant: Date, timeZone: TimeZone): WallTime {
  if (!timeZone) {
    return { year: instant.getFullYear(), month: instant.getMonth(), day: instant.getDate(), minutes: instant.getHours() * 60 + instant.getMinutes() };
  }
  const w = new Date(instant.getTime() + offsetAt(instant.getTime(), timeZone));
  return { year: w.getUTCFullYear(), month: w.getUTCMonth(), day: w.getUTCDate(), minutes: w.getUTCHours() * 60 + w.getUTCMinutes() };
}

/** Instante em que o relógio do fuso marca aquele dia, com `minutes` contados desde a meia-noite. */
export function instantAt(year: number, month: number, day: number, minutes: number, timeZone: TimeZone): Date {
  if (!timeZone) return new Date(year, month, day, 0, minutes);
  const wall = Date.UTC(year, month, day, 0, minutes);
  const first = wall - offsetAt(wall, timeZone);
  const second = wall - offsetAt(first, timeZone);
  // Horário que não existe (relógio adiantado no horário de verão): fica com o instante depois do salto.
  return new Date(second === first || second + offsetAt(second, timeZone) === wall ? second : Math.max(first, second));
}

/** Meia-noite daquele dia no fuso. */
export function startOfLocalDate(date: LocalDate, timeZone: TimeZone): Date {
  const day = parseLocalDate(date);
  return instantAt(day.getFullYear(), day.getMonth(), day.getDate(), 0, timeZone);
}

/** Dia do calendário do fuso naquele instante. */
export function localDateIn(instant: Date, timeZone: TimeZone): LocalDate {
  return wallKey(instant, timeZone).slice(0, 10);
}

/** Soma dias mantendo o horário de parede do fuso. */
export function addDaysInZone(instant: Date, days: number, timeZone: TimeZone): Date {
  if (!timeZone) return addDays(instant, days);
  const wall = wallTime(instant, timeZone);
  const rest = instant.getTime() % MINUTE;
  const at = instantAt(wall.year, wall.month, wall.day + days, wall.minutes, timeZone);
  return new Date(at.getTime() + rest);
}

/** "2026-12-12T20:00" no relógio do fuso. */
export function wallKey(instant: Date, timeZone: TimeZone): string {
  const { year, month, day, minutes } = wallTime(instant, timeZone);
  const pad = (n: number, size = 2) => String(n).padStart(size, '0');
  return `${pad(year, 4)}-${pad(month + 1)}-${pad(day)}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}
