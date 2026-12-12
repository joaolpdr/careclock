import { doseState, isOpen, summarizeDay } from '../dose-state';

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);

describe('doseState', () => {
  it('registradas ficam como foram registradas', () => {
    expect(doseState(at(10, 8), { status: 'TAKEN' }, at(10, 12)).state).toBe('TAKEN');
    expect(doseState(at(10, 8), { status: 'SKIPPED' }, at(10, 12)).state).toBe('SKIPPED');
  });

  it('antes da hora é UPCOMING; dentro da tolerância é DUE; depois é LATE', () => {
    expect(doseState(at(10, 8), undefined, at(10, 7, 59)).state).toBe('UPCOMING');
    expect(doseState(at(10, 8), undefined, at(10, 8, 29), 30)).toMatchObject({ state: 'DUE', minutesPastDue: 29 });
    expect(doseState(at(10, 8), undefined, at(10, 9, 41), 30)).toMatchObject({ state: 'LATE', minutesPastDue: 101 });
  });

  it('a tolerância é configurável', () => {
    expect(doseState(at(10, 8), undefined, at(10, 8, 20), 15).state).toBe('LATE');
    expect(doseState(at(10, 8), undefined, at(10, 8, 20), 60).state).toBe('DUE');
  });

  it('adiada conta a partir do fim do adiamento', () => {
    const snoozed = { status: 'SNOOZED' as const, snoozedUntil: at(10, 8, 15) };
    expect(doseState(at(10, 8), snoozed, at(10, 8, 10))).toMatchObject({ state: 'SNOOZED', dueAt: at(10, 8, 15) });
    expect(doseState(at(10, 8), snoozed, at(10, 8, 20)).state).toBe('DUE');
    expect(doseState(at(10, 8), snoozed, at(10, 9), 30).state).toBe('LATE');
  });

  it('dose de um dia que já acabou, sem registro, é esquecida', () => {
    expect(doseState(at(9, 22), undefined, at(10, 8)).state).toBe('MISSED');
  });

  it('adiamento que cruzou a meia-noite ainda vale hoje', () => {
    const snoozed = { status: 'SNOOZED' as const, snoozedUntil: at(10, 0, 30) };
    expect(doseState(at(9, 23, 50), snoozed, at(10, 0, 40)).state).toBe('DUE');
  });
});

describe('isOpen / summarizeDay', () => {
  it('só pede ação o que não foi resolvido', () => {
    expect(['UPCOMING', 'DUE', 'LATE', 'SNOOZED'].every((s) => isOpen(s as never))).toBe(true);
    expect(['TAKEN', 'SKIPPED', 'MISSED'].some((s) => isOpen(s as never))).toBe(false);
  });

  it('conta tomadas e atrasadas', () => {
    expect(summarizeDay(['TAKEN', 'LATE', 'UPCOMING', 'TAKEN', 'SKIPPED'])).toEqual({ total: 5, taken: 2, late: 1 });
  });
});
