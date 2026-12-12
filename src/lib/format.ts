import { parseLocalDate, toLocalDate } from '@/domain/dates';
import type { DosageUnit, LocalDate, PrescriptionType, Schedule, TreatmentType } from '@/domain/types';

const UNIT_LABEL: Record<DosageUnit, [singular: string, plural: string]> = {
  comprimido: ['comprimido', 'comprimidos'],
  capsula: ['cápsula', 'cápsulas'],
  ml: ['ml', 'ml'],
  gota: ['gota', 'gotas'],
  unidade: ['unidade', 'unidades'],
  aplicacao: ['aplicação', 'aplicações'],
};

const FRACTIONS: Record<string, string> = { '0.25': '¼', '0.5': '½', '0.75': '¾' };

/** 0.5 → "½", 1.5 → "1 ½", 2 → "2", 2.4 → "2,4". */
export function formatAmount(amount: number): string {
  const whole = Math.floor(amount);
  const fraction = FRACTIONS[String(Math.round((amount - whole) * 100) / 100)];
  if (fraction) return whole === 0 ? fraction : `${whole} ${fraction}`;
  return String(Math.round(amount * 100) / 100).replace('.', ',');
}

export function unitLabel(unit: DosageUnit, amount: number): string {
  const [singular, plural] = UNIT_LABEL[unit];
  return amount > 1 ? plural : singular;
}

/** "½ comprimido", "2 comprimidos", "5 ml". */
export function formatDose(amount: number, unit: DosageUnit): string {
  return `${formatAmount(amount)} ${unitLabel(unit, amount)}`;
}

/** "2026-12-10" → "10/12". */
export function formatDayMonth(value: LocalDate): string {
  const [, m, d] = value.split('-');
  return `${d}/${m}`;
}

/** "2026-12-10" → "10/12/2026". */
export function formatDateBR(value: LocalDate): string {
  const [y, m, d] = value.split('-');
  return `${d}/${m}/${y}`;
}

/** "10/12/2026" → "2026-12-10". Devolve null se a data não existe. */
export function parseDateBR(value: string): LocalDate | null {
  const match = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(value);
  if (!match) return null;
  const iso = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  try {
    parseLocalDate(iso);
    return iso;
  } catch {
    return null;
  }
}

/** Aceita "8", "8h", "08:00", "8:30" → "08:00"/"08:30". Devolve null se inválido. */
export function parseTimeInput(value: string): string | null {
  const match = /^\s*(\d{1,2})(?:[:h](\d{2})?)?\s*$/i.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function formatTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

const WEEKDAYS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "Segunda-feira, 7 de dezembro". */
export function formatLongDate(date: Date): string {
  return `${WEEKDAYS[date.getDay()]}, ${date.getDate()} de ${MONTHS[date.getMonth()]}`;
}

/** "25 min", "1h", "1h41" — tempo de atraso ou de adiamento. */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h}h${String(rest).padStart(2, '0')}` : `${h}h`;
}

/** "1× ao dia · 06:00", "2× ao dia · 08:00, 20:00", "8 em 8h". */
export function formatSchedule(schedule: Schedule): string {
  if (schedule.kind === 'INTERVAL') {
    const h = formatAmount(schedule.intervalHours);
    return `${h} em ${h}h`;
  }
  return `${schedule.times.length}× ao dia · ${schedule.times.join(', ')}`;
}

export const TREATMENT_LABEL: Record<TreatmentType, string> = {
  CONTINUOUS: 'Uso contínuo',
  TEMPORARY: 'Temporário',
};

export const PRESCRIPTION_LABEL: Record<PrescriptionType, string> = {
  ISENTO: 'Isento de prescrição',
  SIMPLES: 'Receita simples',
  CONTROLE_ESPECIAL: 'Controle especial',
  ANTIMICROBIANO: 'Antimicrobiano',
};

export const PRESCRIPTION_HINT: Record<PrescriptionType, string> = {
  ISENTO: 'Compra sem receita',
  SIMPLES: 'Receita comum',
  CONTROLE_ESPECIAL: 'Tarja preta/vermelha, receita retida',
  ANTIMICROBIANO: 'Antibióticos, receita retida',
};

export function todayLocal(now: Date = new Date()): LocalDate {
  return toLocalDate(now);
}

/** Primeiro nome em maiúscula para o avatar. */
export function initial(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?';
}
