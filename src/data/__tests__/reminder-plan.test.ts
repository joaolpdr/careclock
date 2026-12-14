import type { MedicationRow } from '@/db/schema';
import { wallKey } from '@/domain/zone';

import type { DoseRecord } from '../dose-records';
import { planReminders, reminderId } from '../reminder-plan';

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);

const med = (over: Partial<MedicationRow> = {}): MedicationRow =>
  ({
    id: 1,
    profileId: 1,
    name: 'Losartana',
    archived: false,
    treatmentType: 'CONTINUOUS',
    startsAt: at(1, 8),
    durationDays: null,
    scheduleKind: 'FIXED_TIMES',
    scheduleTimes: ['08:00', '20:00'],
    intervalHours: null,
    doseAmount: 1,
    ...over,
  }) as MedicationRow;

const log = (over: Partial<DoseRecord>): DoseRecord =>
  ({ medicationId: 1, doseKey: wallKey(over.scheduledAt!, null), recordedAt: at(10, 8), amount: 1, takenAt: null, snoozedUntil: null, note: null, recordedByProfileId: null, ...over }) as DoseRecord;

describe('planReminders', () => {
  it('agenda as próximas doses na janela, em ordem', () => {
    const plan = planReminders([med()], [], at(10, 9), { horizonHours: 24 });
    expect(plan.map((r) => r.at)).toEqual([at(10, 20), at(11, 8)]);
    expect(plan[0].id).toBe(reminderId(1, at(10, 20)));
  });

  it('não notifica doses já tomadas ou puladas', () => {
    const logs = [log({ scheduledAt: at(10, 20), status: 'TAKEN' })];
    const plan = planReminders([med()], logs, at(10, 9), { horizonHours: 24 });
    expect(plan.map((r) => r.at)).toEqual([at(11, 8)]);
  });

  it('dose adiada notifica no fim do adiamento, mesmo depois do horário previsto', () => {
    const logs = [log({ scheduledAt: at(10, 8), status: 'SNOOZED', snoozedUntil: at(10, 9, 15) })];
    const plan = planReminders([med()], logs, at(10, 9), { horizonHours: 12 });
    expect(plan[0]).toMatchObject({ at: at(10, 9, 15), scheduledAt: at(10, 8) });
  });

  it('ignora adiamentos vencidos e remédios encerrados', () => {
    const logs = [log({ scheduledAt: at(10, 8), status: 'SNOOZED', snoozedUntil: at(10, 8, 30) })];
    expect(planReminders([med()], logs, at(10, 9), { horizonHours: 1 })).toEqual([]);
    expect(planReminders([med({ archived: true })], [], at(10, 9))).toEqual([]);
  });

  it('respeita o limite de pendentes do sistema', () => {
    const hourly = med({ scheduleKind: 'INTERVAL', scheduleTimes: null, intervalHours: 1 });
    expect(planReminders([hourly], [], at(10, 9), { max: 5 })).toHaveLength(5);
  });
});
