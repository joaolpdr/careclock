import { changePlan, sameSchedule } from '../reschedule';
import { generateDoseTimes, treatmentEndsAt } from '../schedule';
import type { MedicationPlan } from '../types';

const d = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);
const daily8: MedicationPlan = {
  startsAt: d(1, 8),
  durationDays: 7,
  treatmentType: 'TEMPORARY',
  schedule: { kind: 'FIXED_TIMES', times: ['08:00'] },
  doseAmount: 1,
};

describe('sameSchedule', () => {
  it('compara horários sem ordem e intervalos', () => {
    expect(sameSchedule({ kind: 'FIXED_TIMES', times: ['20:00', '08:00'] }, { kind: 'FIXED_TIMES', times: ['08:00', '20:00'] })).toBe(true);
    expect(sameSchedule({ kind: 'FIXED_TIMES', times: ['08:00'] }, { kind: 'FIXED_TIMES', times: ['08:00', '20:00'] })).toBe(false);
    expect(sameSchedule({ kind: 'INTERVAL', intervalHours: 8 }, { kind: 'INTERVAL', intervalHours: 8 })).toBe(true);
    expect(sameSchedule({ kind: 'INTERVAL', intervalHours: 8 }, { kind: 'FIXED_TIMES', times: ['08:00'] })).toBe(false);
  });
});

describe('changePlan', () => {
  it('08:00 tomada, troca para 09:00 às 08:30: a próxima é amanhã e o fim não muda', () => {
    const plan = changePlan({
      before: daily8,
      schedule: { kind: 'FIXED_TIMES', times: ['09:00'] },
      treatmentType: 'TEMPORARY',
      durationDays: 7,
      now: d(3, 8, 30),
      lastRecordedAt: d(3, 8, 5),
    });
    expect(plan.firstDose).toEqual(d(4, 9));
    expect(plan.startsAt).toEqual(d(4, 9));
    expect(plan.durationDays).toBe(4);
    expect(plan.lastDose).toEqual(d(7, 9));
    const after = { ...daily8, schedule: { kind: 'FIXED_TIMES' as const, times: ['09:00'] }, startsAt: plan.startsAt, durationDays: 4 };
    expect(treatmentEndsAt(after)!.getTime()).toBeLessThanOrEqual(treatmentEndsAt(daily8)!.getTime() + 60 * 60 * 1000);
    expect(generateDoseTimes(after, d(1, 0), d(31, 0)).every((t) => t < treatmentEndsAt(daily8)!)).toBe(true);
  });

  it('antes da dose do dia, a nova dose de hoje vale e nenhuma dose se perde', () => {
    const plan = changePlan({
      before: daily8,
      schedule: { kind: 'FIXED_TIMES', times: ['09:00'] },
      treatmentType: 'TEMPORARY',
      durationDays: 7,
      now: d(3, 7),
      lastRecordedAt: d(2, 8),
    });
    expect(plan.firstDose).toEqual(d(3, 9));
    expect(plan.durationDays).toBe(5);
    expect(plan.lastDose).toEqual(d(7, 9));
  });

  it('nunca passa do fim combinado, mesmo se isso custar um dia', () => {
    const plan = changePlan({
      before: daily8,
      schedule: { kind: 'FIXED_TIMES', times: ['07:00', '12:00'] },
      treatmentType: 'TEMPORARY',
      durationDays: 7,
      now: d(3, 6),
      lastRecordedAt: null,
    });
    expect(plan.firstDose).toEqual(d(3, 7));
    expect(plan.lastDose!.getTime()).toBeLessThan(d(8, 8).getTime());
  });

  it('com mais duração na tela, o fim conta do início original', () => {
    const plan = changePlan({
      before: daily8,
      schedule: { kind: 'FIXED_TIMES', times: ['09:00'] },
      treatmentType: 'TEMPORARY',
      durationDays: 10,
      now: d(3, 7),
    });
    expect(plan.lastDose).toEqual(d(10, 9));
  });

  it('a cada X horas: pula a dose a menos de metade do intervalo da última', () => {
    const plan = changePlan({
      before: { ...daily8, treatmentType: 'CONTINUOUS', durationDays: undefined },
      schedule: { kind: 'INTERVAL', intervalHours: 8 },
      treatmentType: 'CONTINUOUS',
      durationDays: 7,
      now: d(3, 8, 30),
      lastRecordedAt: d(3, 14),
    });
    // Referência 08:00 → 16:00 fica a 2 h da última (menos de 4 h); vai para 00:00.
    expect(plan.firstDose).toEqual(d(4, 0));
    expect(plan).toMatchObject({ durationDays: null, lastDose: null });
  });

  it('horários desiguais: metade da distância até o horário anterior', () => {
    const plan = changePlan({
      before: { ...daily8, treatmentType: 'CONTINUOUS' },
      schedule: { kind: 'FIXED_TIMES', times: ['08:00', '12:00', '20:00'] },
      treatmentType: 'CONTINUOUS',
      durationDays: 7,
      now: d(3, 9),
      lastRecordedAt: d(3, 10, 30),
    });
    // 12:00 fica a 1h30 da última; metade de 4 h é 2 h → 20:00.
    expect(plan.firstDose).toEqual(d(3, 20));
  });

  it('era contínuo e virou temporário com novo horário: a duração conta da nova 1ª dose', () => {
    const plan = changePlan({
      before: { ...daily8, treatmentType: 'CONTINUOUS', durationDays: undefined },
      schedule: { kind: 'FIXED_TIMES', times: ['09:00'] },
      treatmentType: 'TEMPORARY',
      durationDays: 3,
      now: d(3, 7),
    });
    expect(plan).toMatchObject({ startsAt: d(3, 9), durationDays: 3, lastDose: d(5, 9) });
  });

  it('sem mudar o horário, mantém o início e só ajusta a duração', () => {
    expect(changePlan({ before: daily8, schedule: daily8.schedule, treatmentType: 'TEMPORARY', durationDays: 5, now: d(3, 7) })).toEqual({
      startsAt: d(1, 8),
      durationDays: 5,
      firstDose: null,
      lastDose: d(5, 8),
    });
    expect(changePlan({ before: daily8, schedule: daily8.schedule, treatmentType: 'CONTINUOUS', durationDays: 5, now: d(3, 7) })).toMatchObject({
      durationDays: null,
      lastDose: null,
    });
  });

  it('não sobra dose antes do fim, ou duração inválida: erro em português', () => {
    const base = { before: daily8, schedule: { kind: 'FIXED_TIMES' as const, times: ['09:00'] }, treatmentType: 'TEMPORARY' as const };
    expect(() => changePlan({ ...base, durationDays: 7, now: d(8, 10) })).toThrow('aumente a duração');
    expect(() => changePlan({ ...base, durationDays: 0, now: d(3, 7) })).toThrow('Informe a duração');
  });

  it('no fuso do paciente', () => {
    const zone = 'America/Sao_Paulo';
    const at = (iso: string) => new Date(`2026-12-${iso}:00-03:00`);
    const plan = changePlan({
      before: { ...daily8, startsAt: at('01T08:00'), timeZone: zone },
      schedule: { kind: 'FIXED_TIMES', times: ['09:00'] },
      treatmentType: 'TEMPORARY',
      durationDays: 7,
      now: at('03T08:30'),
      lastRecordedAt: at('03T08:00'),
    });
    expect(plan.firstDose).toEqual(at('04T09:00'));
    expect(plan.lastDose).toEqual(at('07T09:00'));
  });
});
