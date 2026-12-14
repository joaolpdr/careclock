import type { DoseLogRow, DoseSnoozeRow } from '@/db/schema';

/** O que as telas precisam saber de uma dose: o registro de verdade ou o adiamento deste aparelho. */
export type DoseRecord = Omit<DoseLogRow, 'id' | 'uid' | 'status' | 'version' | 'stockUid' | 'stockClock' | 'recordedByMember'> & {
  status: DoseLogRow['status'] | 'SNOOZED';
  snoozedUntil: Date | null;
};

/** Junta registros e adiamentos. O registro vence: dose tomada não continua "adiada". */
export function mergeDoseRecords(logs: DoseLogRow[], snoozes: DoseSnoozeRow[]): DoseRecord[] {
  const logged = new Set(logs.map((l) => `${l.medicationId}|${l.doseKey}`));
  return [
    ...logs.map((l) => ({ ...l, snoozedUntil: null })),
    ...snoozes
      .filter((s) => !logged.has(`${s.medicationId}|${s.doseKey}`))
      .map(
        (s): DoseRecord => ({
          medicationId: s.medicationId,
          doseKey: s.doseKey,
          scheduledAt: s.scheduledAt,
          status: 'SNOOZED',
          snoozedUntil: s.until,
          recordedAt: s.scheduledAt,
          amount: 0,
          takenAt: null,
          note: null,
          recordedByProfileId: null,
        }),
      ),
  ].sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
}
