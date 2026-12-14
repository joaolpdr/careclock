import { parseLocalTime } from './dates';
import type { MedicationPlan, Schedule } from './types';
import { addDaysInZone, instantAt, wallTime } from './zone';

const MS_PER_HOUR = 60 * 60 * 1000;

function sortedMinutesOfDay(times: string[]): number[] {
  if (times.length === 0) throw new Error('Informe ao menos um horário');
  const minutes = times.map((t) => {
    const { hours, minutes: m } = parseLocalTime(t);
    return hours * 60 + m;
  });
  if (new Set(minutes).size !== minutes.length) throw new Error('Horário duplicado');
  return minutes.sort((a, b) => a - b);
}

function assertValidInterval(intervalHours: number): void {
  if (!(intervalHours > 0) || !Number.isFinite(intervalHours)) {
    throw new Error(`Intervalo inválido: ${intervalHours}`);
  }
}

export function dosesPerDay(schedule: Schedule): number {
  if (schedule.kind === 'FIXED_TIMES') return sortedMinutesOfDay(schedule.times).length;
  assertValidInterval(schedule.intervalHours);
  return 24 / schedule.intervalHours;
}

/** Fim (exclusivo) do tratamento. `null` para uso contínuo. */
export function treatmentEndsAt(plan: MedicationPlan): Date | null {
  if (plan.treatmentType === 'CONTINUOUS') return null;
  if (!plan.durationDays || plan.durationDays <= 0) {
    throw new Error('Tratamento temporário exige duração em dias');
  }
  return addDaysInZone(plan.startsAt, plan.durationDays, plan.timeZone);
}

/**
 * Itera os horários das doses a partir de `from` (inclusive), em ordem,
 * respeitando início e fim do tratamento. Infinito para uso contínuo.
 */
export function* iterateDoseTimes(plan: MedicationPlan, from: Date): Generator<Date> {
  const endsAt = treatmentEndsAt(plan);
  const lower = Math.max(from.getTime(), plan.startsAt.getTime());
  const beforeEnd = (d: Date) => endsAt === null || d.getTime() < endsAt.getTime();

  if (plan.schedule.kind === 'INTERVAL') {
    assertValidInterval(plan.schedule.intervalHours);
    const step = plan.schedule.intervalHours * MS_PER_HOUR;
    const anchor = plan.startsAt.getTime();
    let k = Math.ceil((lower - anchor) / step);
    while (true) {
      const dose = new Date(anchor + k * step);
      if (!beforeEnd(dose)) return;
      yield dose;
      k++;
    }
  }

  const minutes = sortedMinutesOfDay(plan.schedule.times);
  const firstDay = wallTime(new Date(lower), plan.timeZone);
  for (let offset = 0; ; offset++) {
    for (const m of minutes) {
      const dose = instantAt(firstDay.year, firstDay.month, firstDay.day + offset, m, plan.timeZone);
      if (dose.getTime() < lower) continue;
      if (!beforeEnd(dose)) return;
      yield dose;
    }
  }
}

/** Horários das doses na janela `[from, to)`. */
export function generateDoseTimes(plan: MedicationPlan, from: Date, to: Date): Date[] {
  const doses: Date[] = [];
  if (to.getTime() <= from.getTime()) return doses;
  for (const dose of iterateDoseTimes(plan, from)) {
    if (dose.getTime() >= to.getTime()) break;
    doses.push(dose);
  }
  return doses;
}
