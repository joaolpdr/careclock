import type { Schedule } from './types';
import { wallKey, type TimeZone } from './zone';

/**
 * Identidade de uma dose: é ela que impede o registro em dobro (RF-29).
 * - Horários fixos: o horário de parede do paciente ("2026-12-12T20:00"). Continua a mesma dose
 *   se o aparelho mudar de fuso, e é igual nos celulares de todos os cuidadores.
 * - A cada X horas: o instante em UTC, porque o intervalo não depende do relógio de ninguém.
 */
export function doseKey(schedule: Pick<Schedule, 'kind'>, scheduledAt: Date, timeZone?: TimeZone): string {
  return schedule.kind === 'FIXED_TIMES' ? wallKey(scheduledAt, timeZone) : `${scheduledAt.toISOString().slice(0, 16)}Z`;
}

export interface IdentifiedDose {
  medicationId: number;
  doseKey: string;
  scheduledAt: Date;
}

export interface DoseOwner {
  medicationId: number;
  schedule: Pick<Schedule, 'kind'>;
  timeZone?: TimeZone;
}

/**
 * O registro é desta dose? Mesma identidade OU mesmo instante, como no servidor. O instante cobre o esquema
 * que mudou de "horários fixos" para "a cada X horas" (ou o contrário) e o paciente que mudou de fuso:
 * a dose já registrada não pode voltar a aparecer como pendente.
 */
export function isSameDose(record: IdentifiedDose, owner: DoseOwner, scheduledAt: Date): boolean {
  if (record.medicationId !== owner.medicationId) return false;
  return record.scheduledAt.getTime() === scheduledAt.getTime() || record.doseKey === doseKey(owner.schedule, scheduledAt, owner.timeZone);
}

/** Índice para procurar o registro de muitas doses sem percorrer a lista a cada uma. A identidade vem antes do instante. */
export function indexDoses<T extends IdentifiedDose>(records: T[]): (owner: DoseOwner, scheduledAt: Date) => T | undefined {
  const byKey = new Map<string, T>();
  const byInstant = new Map<string, T>();
  const add = (index: Map<string, T>, key: string, record: T) => {
    if (!index.has(key)) index.set(key, record);
  };
  for (const r of records) {
    add(byKey, `${r.medicationId}|${r.doseKey}`, r);
    add(byInstant, `${r.medicationId}|${r.scheduledAt.getTime()}`, r);
  }
  return (owner, scheduledAt) =>
    byKey.get(`${owner.medicationId}|${doseKey(owner.schedule, scheduledAt, owner.timeZone)}`) ??
    byInstant.get(`${owner.medicationId}|${scheduledAt.getTime()}`);
}
