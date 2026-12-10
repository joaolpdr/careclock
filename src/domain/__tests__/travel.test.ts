import { planTravel } from '../travel';
import type { MedicationPlan } from '../types';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

const levotiroxina: MedicationPlan = {
  startsAt: at(2026, 1, 1, 6),
  treatmentType: 'CONTINUOUS',
  schedule: { kind: 'FIXED_TIMES', times: ['06:00'] },
  doseAmount: 1,
};

const metformina: MedicationPlan = {
  startsAt: at(2026, 1, 1, 8),
  treatmentType: 'CONTINUOUS',
  schedule: { kind: 'FIXED_TIMES', times: ['08:00', '20:00'] },
  doseAmount: 1,
};

const trip = { departureOn: '2026-12-20', returnOn: '2026-12-29', marginDays: 2 };
const now = at(2026, 12, 10, 12);

describe('planTravel', () => {
  it('calcula a quantidade dos dias da viagem (inclusive) + margem', () => {
    const [item] = planTravel(
      [{ id: 'levo', plan: levotiroxina, stock: 100, unitsPerPackage: 30 }],
      trip,
      now,
    );
    // 10 dias de viagem + 2 de margem = 12 comprimidos
    expect(item.required).toBe(12);
    expect(item.packages).toBe(1);
    expect(item.status).toBe('OK');
  });

  it('projeta o estoque até a partida e aponta o déficit', () => {
    const [item] = planTravel(
      [{ id: 'met', plan: metformina, stock: 40, unitsPerPackage: 30 }],
      trip,
      now,
    );
    // consumo de 10/12 12:00 até 20/12 00:00 = 10/12 20h + 11..19 (9 dias × 2) = 19
    expect(item.projectedStockAtDeparture).toBe(21);
    expect(item.required).toBe(24);
    expect(item.shortfall).toBe(3);
    expect(item.status).toBe('INSUFFICIENT');
  });

  it('estoque projetado nunca fica negativo', () => {
    const [item] = planTravel([{ id: 'met', plan: metformina, stock: 5 }], trip, now);
    expect(item.projectedStockAtDeparture).toBe(0);
    expect(item.shortfall).toBe(24);
    expect(item.packages).toBeNull();
  });

  it('antibiótico que termina no meio da viagem conta só os dias restantes, sem margem extra', () => {
    const antibiotico: MedicationPlan = {
      startsAt: at(2026, 12, 18, 8),
      treatmentType: 'TEMPORARY',
      durationDays: 7, // termina 25/12 08:00 (exclusivo)
      schedule: { kind: 'INTERVAL', intervalHours: 12 },
      doseAmount: 1,
    };
    const [item] = planTravel([{ id: 'amox', plan: antibiotico, stock: 14 }], trip, now);
    // doses de 20/12 08:00 até 24/12 20:00 = 10
    expect(item.required).toBe(10);
  });

  it('tratamento que não está ativo na viagem fica fora da lista', () => {
    const antigo: MedicationPlan = {
      startsAt: at(2026, 11, 1, 8),
      treatmentType: 'TEMPORARY',
      durationDays: 5,
      schedule: { kind: 'FIXED_TIMES', times: ['08:00'] },
      doseAmount: 1,
    };
    expect(planTravel([{ id: 'x', plan: antigo, stock: 0 }], trip, now)).toEqual([]);
  });

  it('meio comprimido arredonda para cima', () => {
    const [item] = planTravel(
      [{ id: 'meio', plan: { ...levotiroxina, doseAmount: 0.5 }, stock: 100 }],
      { departureOn: '2026-12-20', returnOn: '2026-12-26', marginDays: 0 },
      now,
    );
    expect(item.required).toBe(4); // 7 × 0.5 = 3.5 → 4
  });

  it('viagem já em andamento usa o estoque atual', () => {
    const [item] = planTravel(
      [{ id: 'met', plan: metformina, stock: 10 }],
      { departureOn: '2026-12-08', returnOn: '2026-12-12', marginDays: 0 },
      now,
    );
    expect(item.projectedStockAtDeparture).toBe(10);
  });

  it('valida datas e margem', () => {
    expect(() =>
      planTravel([], { departureOn: '2026-12-20', returnOn: '2026-12-19', marginDays: 0 }, now),
    ).toThrow('volta');
    expect(() => planTravel([], { ...trip, marginDays: -1 }, now)).toThrow('margem');
  });
});
