import { firstDoseAt } from '../first-dose';

const now = new Date(2026, 11, 7, 9, 41); // segunda, 07/12/2026 09:41

describe('firstDoseAt', () => {
  it('horários fixos: próximo horário de hoje', () => {
    expect(firstDoseAt({ kind: 'FIXED_TIMES', times: ['22:00'] }, now)).toEqual(new Date(2026, 11, 7, 22, 0));
    expect(firstDoseAt({ kind: 'FIXED_TIMES', times: ['20:00', '08:00'] }, now)).toEqual(new Date(2026, 11, 7, 20, 0));
  });

  it('horários fixos: se todos já passaram, o primeiro de amanhã (inclusive na virada do mês)', () => {
    expect(firstDoseAt({ kind: 'FIXED_TIMES', times: ['06:00', '08:00'] }, now)).toEqual(new Date(2026, 11, 8, 6, 0));
    const endOfMonth = new Date(2026, 10, 30, 23, 0);
    expect(firstDoseAt({ kind: 'FIXED_TIMES', times: ['08:00'] }, endOfMonth)).toEqual(new Date(2026, 11, 1, 8, 0));
  });

  it('horário igual ao instante atual ainda conta como hoje', () => {
    expect(firstDoseAt({ kind: 'FIXED_TIMES', times: ['09:41'] }, now)).toEqual(now);
  });

  it('intervalo: avança de X em X horas até o futuro', () => {
    expect(firstDoseAt({ kind: 'INTERVAL', intervalHours: 8 }, now, '06:00')).toEqual(new Date(2026, 11, 7, 14, 0));
    expect(firstDoseAt({ kind: 'INTERVAL', intervalHours: 8 }, now, '22:00')).toEqual(new Date(2026, 11, 7, 22, 0));
    expect(firstDoseAt({ kind: 'INTERVAL', intervalHours: 12 }, new Date(2026, 11, 7, 23, 0), '08:00')).toEqual(
      new Date(2026, 11, 8, 8, 0),
    );
  });

  it('valida as entradas', () => {
    expect(() => firstDoseAt({ kind: 'FIXED_TIMES', times: [] }, now)).toThrow();
    expect(() => firstDoseAt({ kind: 'INTERVAL', intervalHours: 0 }, now, '08:00')).toThrow();
    expect(() => firstDoseAt({ kind: 'INTERVAL', intervalHours: 8 }, now)).toThrow();
  });
});
