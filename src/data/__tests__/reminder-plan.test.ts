import type { MedicationRow } from '@/db/schema';
import { wallKey } from '@/domain/zone';

import type { DoseRecord } from '../dose-records';
import { planContinueNotice, planReminders, reminderId, resolvedReminderIds } from '../reminder-plan';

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

describe('planContinueNotice (A4)', () => {
  it('avisa 1 minuto depois do último lembrete quando a janela acaba antes das próximas doses', () => {
    const plan = planReminders([med()], [], at(10, 9), { horizonHours: 24 });
    expect(planContinueNotice([med()], [], plan, at(10, 9))).toEqual(at(11, 8, 1));
  });

  it('também quando o limite de pendentes corta o plano', () => {
    const hourly = med({ scheduleKind: 'INTERVAL', scheduleTimes: null, intervalHours: 1 });
    const plan = planReminders([hourly], [], at(10, 9), { max: 3 });
    const last = plan[plan.length - 1].at;
    expect(planContinueNotice([hourly], [], plan, at(10, 9))).toEqual(new Date(last.getTime() + 60_000));
  });

  it('não avisa quando o tratamento acaba dentro do plano', () => {
    const short = med({ treatmentType: 'TEMPORARY', startsAt: at(10, 8), durationDays: 1 });
    const plan = planReminders([short], [], at(10, 9));
    expect(plan.length).toBeGreaterThan(0);
    expect(planContinueNotice([short], [], plan, at(10, 9))).toBeNull();
  });

  it('não avisa sem remédios ativos', () => {
    expect(planContinueNotice([med({ archived: true })], [], [], at(10, 9))).toBeNull();
  });

  it('sem lembretes no plano, avisa na hora da primeira dose que ficou de fora', () => {
    expect(planContinueNotice([med()], [], [], at(10, 9))).toEqual(at(10, 20));
  });
});

describe('resolvedReminderIds (A1)', () => {
  const shown = (h: number) => ({ identifier: reminderId(1, at(10, h)), medicationId: 1, scheduledAt: at(10, h) });

  it('aponta doses tomadas ou puladas, inclusive registradas em outro celular', () => {
    const logs = [
      log({ scheduledAt: at(10, 8), status: 'TAKEN', recordedByProfileId: 9 }),
      log({ scheduledAt: at(10, 20), status: 'SNOOZED', snoozedUntil: at(10, 20, 15) }),
    ];
    expect(resolvedReminderIds([shown(8), shown(20)], [med()], logs)).toEqual([reminderId(1, at(10, 8))]);
  });

  it('não mexe em aviso de remédio que a lista ainda não trouxe', () => {
    const logs = [log({ scheduledAt: at(10, 8), status: 'SKIPPED' })];
    expect(resolvedReminderIds([shown(8)], [], logs)).toEqual([]);
  });
});
