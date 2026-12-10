import { addDays, daysBetween, parseLocalDate, parseLocalTime, toLocalDate } from '../dates';

describe('dates', () => {
  it('parseLocalDate cria meia-noite local', () => {
    const d = parseLocalDate('2026-12-05');
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 11, 5, 0]);
  });

  it('parseLocalDate rejeita formato inválido', () => {
    expect(() => parseLocalDate('05/12/2026')).toThrow('Data inválida');
    expect(() => parseLocalDate('2026-02-30')).toThrow('Data inválida');
  });

  it('parseLocalTime retorna horas e minutos', () => {
    expect(parseLocalTime('08:30')).toEqual({ hours: 8, minutes: 30 });
    expect(() => parseLocalTime('24:00')).toThrow('Horário inválido');
    expect(() => parseLocalTime('8h')).toThrow('Horário inválido');
  });

  it('toLocalDate formata com zero à esquerda', () => {
    expect(toLocalDate(new Date(2026, 0, 3, 15))).toBe('2026-01-03');
  });

  it('addDays soma dias de calendário preservando o horário', () => {
    const d = addDays(new Date(2026, 11, 30, 20, 0), 3);
    expect(toLocalDate(d)).toBe('2027-01-02');
    expect(d.getHours()).toBe(20);
  });

  it('daysBetween conta dias de calendário', () => {
    expect(daysBetween('2026-12-05', '2026-12-05')).toBe(0);
    expect(daysBetween('2026-12-05', '2027-01-04')).toBe(30);
    expect(daysBetween('2026-12-10', '2026-12-05')).toBe(-5);
  });
});
