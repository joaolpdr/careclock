import type { DoseOwner } from '@/domain/dose-identity';
import { dosesPerDay, treatmentEndsAt } from '@/domain/schedule';
import type { MedicationPlan, Schedule } from '@/domain/types';

import type { MedicationRow, NewMedicationRow } from './schema';

type ScheduleColumns = Pick<MedicationRow, 'scheduleKind' | 'scheduleTimes' | 'intervalHours'>;

/** Dados do remédio que identificam as doses dele. */
export function doseOwner(med: Pick<MedicationRow, 'id' | 'scheduleKind'> & Partial<Pick<MedicationRow, 'timeZone'>>): DoseOwner {
  return { medicationId: med.id, schedule: { kind: med.scheduleKind } as DoseOwner['schedule'], timeZone: med.timeZone };
}

export function scheduleFromRow(row: ScheduleColumns): Schedule {
  if (row.scheduleKind === 'FIXED_TIMES') {
    if (!row.scheduleTimes?.length) throw new Error('Agendamento sem horários');
    return { kind: 'FIXED_TIMES', times: row.scheduleTimes };
  }
  if (row.intervalHours == null) throw new Error('Agendamento sem intervalo');
  return { kind: 'INTERVAL', intervalHours: row.intervalHours };
}

export function scheduleToRow(schedule: Schedule): ScheduleColumns {
  return schedule.kind === 'FIXED_TIMES'
    ? { scheduleKind: 'FIXED_TIMES', scheduleTimes: [...schedule.times].sort(), intervalHours: null }
    : { scheduleKind: 'INTERVAL', scheduleTimes: null, intervalHours: schedule.intervalHours };
}

export function toMedicationPlan(
  row: Pick<MedicationRow, 'startsAt' | 'durationDays' | 'treatmentType' | 'doseAmount'> &
    Partial<Pick<MedicationRow, 'timeZone'>> &
    ScheduleColumns,
): MedicationPlan {
  return {
    startsAt: row.startsAt,
    durationDays: row.durationDays ?? undefined,
    treatmentType: row.treatmentType,
    schedule: scheduleFromRow(row),
    doseAmount: row.doseAmount,
    timeZone: row.timeZone,
  };
}

/** Garante que os dados persistidos formam um plano válido (lança erro em português). */
export function assertValidMedication(
  row: Pick<NewMedicationRow, 'name' | 'stockQuantity' | 'unitsPerPackage'>,
  plan: MedicationPlan,
): void {
  if (!row.name.trim()) throw new Error('Informe o nome do medicamento');
  if (!(plan.doseAmount > 0)) throw new Error('A dose deve ser maior que zero');
  if (row.stockQuantity != null && !(row.stockQuantity >= 0)) {
    throw new Error('O estoque não pode ser negativo');
  }
  if (row.unitsPerPackage != null && !(row.unitsPerPackage > 0)) {
    throw new Error('A embalagem deve ter quantidade maior que zero');
  }
  dosesPerDay(plan.schedule);
  treatmentEndsAt(plan);
}
