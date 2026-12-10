import type { LocalDate, LocalTime } from './types';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{2}):(\d{2})$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** `YYYY-MM-DD` → Date à meia-noite local. */
export function parseLocalDate(value: LocalDate): Date {
  const match = DATE_RE.exec(value);
  if (!match) throw new Error(`Data inválida: ${value}`);
  const [, y, m, d] = match.map(Number);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    throw new Error(`Data inválida: ${value}`);
  }
  return date;
}

export function parseLocalTime(value: LocalTime): { hours: number; minutes: number } {
  const match = TIME_RE.exec(value);
  const hours = match ? Number(match[1]) : NaN;
  const minutes = match ? Number(match[2]) : NaN;
  if (!(hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59)) {
    throw new Error(`Horário inválido: ${value}`);
  }
  return { hours, minutes };
}

export function toLocalDate(date: Date): LocalDate {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Soma dias de calendário (preserva o horário local, imune a horário de verão). */
export function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Diferença em dias de calendário: `to - from`. */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  const utc = (v: LocalDate) => {
    const d = parseLocalDate(v);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };
  return Math.round((utc(to) - utc(from)) / MS_PER_DAY);
}

export function addDaysToLocalDate(value: LocalDate, days: number): LocalDate {
  return toLocalDate(addDays(parseLocalDate(value), days));
}
