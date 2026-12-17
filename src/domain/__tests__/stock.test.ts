import { consumptionBetween, stockCountToSave, stockForecast } from '../stock';
import type { MedicationPlan } from '../types';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

const metformina: MedicationPlan = {
  startsAt: at(2026, 1, 1, 8),
  treatmentType: 'CONTINUOUS',
  schedule: { kind: 'FIXED_TIMES', times: ['08:00', '20:00'] },
  doseAmount: 1,
};

describe('consumptionBetween', () => {
  it('soma doseAmount de cada dose na janela', () => {
    expect(consumptionBetween(metformina, at(2026, 12, 5), at(2026, 12, 8))).toBe(6);
    expect(
      consumptionBetween({ ...metformina, doseAmount: 0.5 }, at(2026, 12, 5), at(2026, 12, 6)),
    ).toBe(1);
  });
});

describe('stockForecast', () => {
  it('calcula a data em que o estoque acaba e o alerta de estoque baixo', () => {
    // 10 comprimidos, 2/dia a partir de 05/12 08:00 → última dose coberta: 09/12 20:00
    const f = stockForecast(metformina, 10, at(2026, 12, 5, 7), { lowStockLeadDays: 3 });
    expect(f.lastCoveredDoseAt).toEqual(at(2026, 12, 9, 20));
    expect(f.runsOutAt).toEqual(at(2026, 12, 10, 8));
    expect(f.daysRemaining).toBe(5);
    expect(f.lowStockAlertOn).toBe('2026-12-07');
    expect(f.status).toBe('OK');
  });

  it('status LOW quando o alerta já passou', () => {
    const f = stockForecast(metformina, 4, at(2026, 12, 5, 7), { lowStockLeadDays: 3 });
    expect(f.status).toBe('LOW');
  });

  it('status EMPTY quando não cobre nem a próxima dose', () => {
    const f = stockForecast(metformina, 0.5, at(2026, 12, 5, 7));
    expect(f.status).toBe('EMPTY');
    expect(f.runsOutAt).toEqual(at(2026, 12, 5, 8));
    expect(f.daysRemaining).toBe(0);
  });

  it('temporário com estoque suficiente nunca acaba', () => {
    const antibiotico: MedicationPlan = {
      startsAt: at(2026, 12, 5, 8),
      treatmentType: 'TEMPORARY',
      durationDays: 7,
      schedule: { kind: 'INTERVAL', intervalHours: 8 },
      doseAmount: 1,
    };
    const f = stockForecast(antibiotico, 21, at(2026, 12, 5, 7));
    expect(f.runsOutAt).toBeNull();
    expect(f.lowStockAlertOn).toBeNull();
    expect(f.status).toBe('SUFFICIENT_UNTIL_END');
  });

  it('rejeita estoque negativo', () => {
    expect(() => stockForecast(metformina, -1, at(2026, 12, 5))).toThrow();
  });

  it('rejeita dose zero', () => {
    expect(() => stockForecast({ ...metformina, doseAmount: 0 }, 10, at(2026, 12, 5))).toThrow('Dose');
  });
});

describe('stockCountToSave', () => {
  it('só conta o que a pessoa mudou no campo', () => {
    expect(stockCountToSave(null, '')).toBeNull();
    expect(stockCountToSave('10 ', '10')).toBeNull();
    expect(stockCountToSave('12', '10')).toBe('12');
    expect(stockCountToSave('', '10')).toBe('');
  });
});
