import { parseLocalTime } from './dates';
import { firstDoseAt } from './first-dose';
import { generateDoseTimes, iterateDoseTimes } from './schedule';
import type { MedicationPlan, Schedule, TreatmentType } from './types';
import { addDaysInZone, wallKey, wallTime, type TimeZone } from './zone';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export function sameSchedule(a: Schedule, b: Schedule): boolean {
  if (a.kind === 'INTERVAL' || b.kind === 'INTERVAL') {
    return a.kind === b.kind && (a as { intervalHours: number }).intervalHours === (b as { intervalHours: number }).intervalHours;
  }
  const x = [...a.times].sort();
  const y = [...b.times].sort();
  return x.length === y.length && x.every((t, i) => t === y[i]);
}

/** Tempo entre esta dose e a anterior do mesmo esquema. */
function gapBefore(schedule: Schedule, dose: Date, timeZone: TimeZone): number {
  if (schedule.kind === 'INTERVAL') return schedule.intervalHours * 60 * MINUTE_MS;
  const minutes = schedule.times.map((t) => parseLocalTime(t).hours * 60 + parseLocalTime(t).minutes).sort((a, b) => a - b);
  const i = minutes.indexOf(wallTime(dose, timeZone).minutes);
  // Horário que não existe no dia (horário de verão): vale a média do dia.
  if (i < 0) return DAY_MS / minutes.length;
  const previous = i > 0 ? minutes[i - 1] : minutes[minutes.length - 1] - 24 * 60;
  return (minutes[i] - previous) * MINUTE_MS;
}

function lastDoseOf(plan: MedicationPlan): Date | null {
  let last: Date | null = null;
  for (const dose of iterateDoseTimes(plan, plan.startsAt)) last = dose;
  return last;
}

export interface PlanChange {
  /** O plano salvo, antes da edição. */
  before: MedicationPlan;
  schedule: Schedule;
  treatmentType: TreatmentType;
  /** Duração escolhida na tela, contada do início original do tratamento. */
  durationDays: number;
  now: Date;
  /** Última dose tomada ou pulada (o mais tarde entre o horário previsto e o da tomada). */
  lastRecordedAt?: Date | null;
}

export interface ChangedPlan {
  startsAt: Date;
  /** Nulo para uso contínuo. */
  durationDays: number | null;
  /** Primeira dose do novo esquema. Nulo se o esquema não mudou. */
  firstDose: Date | null;
  /** Última dose do tratamento. Nulo para uso contínuo. */
  lastDose: Date | null;
}

/**
 * Plano depois da edição do remédio (A2):
 * - mudou o horário: a 1ª dose é a próxima do novo esquema, sem cair a menos de metade do intervalo da última
 *   dose tomada ou pulada (08:00 tomada, troca para 09:00 às 08:30: a próxima é amanhã às 09:00);
 * - tratamento temporário: o fim continua o do plano original. A duração é recontada em dias inteiros
 *   (é o que o servidor guarda), a maior possível sem nenhuma dose depois daquele fim.
 */
export function changePlan(change: PlanChange): ChangedPlan {
  const { before, schedule, treatmentType, now } = change;
  const timeZone = before.timeZone;
  const temporary = treatmentType === 'TEMPORARY';
  if (temporary && !(change.durationDays > 0)) throw new Error('Informe a duração do tratamento');
  const durationDays = temporary ? change.durationDays : null;

  if (sameSchedule(before.schedule, schedule)) {
    const plan: MedicationPlan = { ...before, schedule, treatmentType, durationDays: durationDays ?? undefined };
    return { startsAt: before.startsAt, durationDays, firstDose: null, lastDose: temporary ? lastDoseOf(plan) : null };
  }

  const reference = wallKey(before.startsAt, timeZone).slice(11);
  const open: MedicationPlan = {
    startsAt: firstDoseAt(schedule, now, reference, timeZone),
    schedule,
    treatmentType: 'CONTINUOUS',
    doseAmount: before.doseAmount,
    timeZone,
  };
  const last = change.lastRecordedAt?.getTime();
  let startsAt = open.startsAt;
  for (const dose of iterateDoseTimes(open, open.startsAt)) {
    startsAt = dose;
    if (last == null || Math.abs(dose.getTime() - last) >= gapBefore(schedule, dose, timeZone) / 2) break;
  }
  if (!temporary) return { startsAt, durationDays: null, firstDose: startsAt, lastDose: null };

  const temporaryPlan = (days: number): MedicationPlan => ({ ...open, startsAt, treatmentType: 'TEMPORARY', durationDays: days });
  // Era uso contínuo: a duração conta da nova 1ª dose.
  if (before.treatmentType !== 'TEMPORARY') {
    return { startsAt, durationDays, firstDose: startsAt, lastDose: lastDoseOf(temporaryPlan(change.durationDays)) };
  }

  const end = addDaysInZone(before.startsAt, change.durationDays, timeZone);
  // Um dia a mais cobre o horário de verão; depois tira dias enquanto houver dose no fim combinado ou depois dele.
  let days = Math.max(0, Math.ceil((end.getTime() - startsAt.getTime()) / DAY_MS) + 1);
  while (days > 0 && generateDoseTimes(temporaryPlan(days), end, addDaysInZone(startsAt, days, timeZone)).length) days--;
  if (days === 0) throw new Error('Com esse horário não sobra nenhuma dose até o fim do tratamento. Para continuar, aumente a duração.');
  return { startsAt, durationDays: days, firstDose: startsAt, lastDose: lastDoseOf(temporaryPlan(days)) };
}
