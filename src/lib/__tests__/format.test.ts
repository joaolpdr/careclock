import {
  formatAmount,
  formatDateBR,
  formatDayMonth,
  formatDose,
  formatDuration,
  formatLongDate,
  formatSchedule,
  parseDateBR,
  parseTimeInput,
} from '../format';

describe('format', () => {
  it('formata frações de dose como no mockup', () => {
    expect(formatAmount(0.5)).toBe('½');
    expect(formatAmount(1.5)).toBe('1 ½');
    expect(formatAmount(2.4)).toBe('2,4');
    expect(formatDose(0.5, 'comprimido')).toBe('½ comprimido');
    expect(formatDose(2, 'comprimido')).toBe('2 comprimidos');
    expect(formatDose(5, 'ml')).toBe('5 ml');
    expect(formatDose(1, 'capsula')).toBe('1 cápsula');
  });

  it('converte datas entre ISO e o formato brasileiro', () => {
    expect(formatDateBR('2026-12-10')).toBe('10/12/2026');
    expect(formatDayMonth('2026-12-10')).toBe('10/12');
    expect(parseDateBR('10/11/2026')).toBe('2026-11-10');
    expect(parseDateBR('1/2/2026')).toBe('2026-02-01');
    expect(parseDateBR('31/02/2026')).toBeNull();
    expect(parseDateBR('ontem')).toBeNull();
  });

  it('entende horários digitados de jeitos diferentes', () => {
    expect(parseTimeInput('8')).toBe('08:00');
    expect(parseTimeInput('8h')).toBe('08:00');
    expect(parseTimeInput('22:00')).toBe('22:00');
    expect(parseTimeInput('7:30')).toBe('07:30');
    expect(parseTimeInput('25:00')).toBeNull();
    expect(parseTimeInput('abc')).toBeNull();
  });

  it('descreve data longa e agendamento', () => {
    expect(formatLongDate(new Date(2026, 11, 7))).toBe('Segunda-feira, 7 de dezembro');
    expect(formatSchedule({ kind: 'FIXED_TIMES', times: ['08:00', '20:00'] })).toBe('2× ao dia · 08:00, 20:00');
    expect(formatSchedule({ kind: 'INTERVAL', intervalHours: 8 })).toBe('8 em 8h');
  });
});

describe('formatDuration', () => {
  it('minutos, horas e horas com minutos', () => {
    expect(formatDuration(0)).toBe('0 min');
    expect(formatDuration(25)).toBe('25 min');
    expect(formatDuration(60)).toBe('1h');
    expect(formatDuration(101)).toBe('1h41');
    expect(formatDuration(125)).toBe('2h05');
  });
});
