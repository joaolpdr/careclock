import { indexDoses, type DoseOwner, type IdentifiedDose } from './dose-identity';

export interface HistoryEntry<T> {
  at: Date;
  record?: T;
}

/**
 * Doses previstas pelo plano atual e, junto, os registros que não caem em nenhuma delas, em ordem de horário.
 * Depois de mudar o horário, as doses tomadas ou puladas no esquema antigo continuam no histórico.
 */
export function historyEntries<T extends IdentifiedDose & { status: string }>(times: Date[], records: T[], owner: DoseOwner): HistoryEntry<T>[] {
  const find = indexDoses(records);
  const shown = new Set<T>();
  const entries: HistoryEntry<T>[] = times.map((at) => {
    const record = find(owner, at);
    if (record) shown.add(record);
    return { at, record };
  });
  for (const record of records) {
    // Um adiamento solto não é registro: a dose dele saiu do plano.
    if (record.medicationId === owner.medicationId && record.status !== 'SNOOZED' && !shown.has(record)) entries.push({ at: record.scheduledAt, record });
  }
  return entries.sort((a, b) => a.at.getTime() - b.at.getTime());
}
