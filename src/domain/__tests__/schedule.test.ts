import { dosesPerDay, generateDoseTimes, treatmentEndsAt } from '../schedule';
import type { MedicationPlan } from '../types';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

const continuousFixed: MedicationPlan = {
  startsAt: at(2026, 12, 5, 7, 0),
  treatmentType: 'CONTINUOUS',
  schedule: { kind: 'FIXED_TIMES', times: ['20:00', '08:00'] },
  doseAmount: 1,
};

describe('dosesPerDay', () => {
  it('horários fixos = quantidade de horários', () => {
    expect(dosesPerDay(continuousFixed.schedule)).toBe(2);
  });
  it('intervalo = 24 / intervalo', () => {
    expect(dosesPerDay({ kind: 'INTERVAL', intervalHours: 8 })).toBe(3);
    expect(dosesPerDay({ kind: 'INTERVAL', intervalHours: 48 })).toBe(0.5);
  });
  it('rejeita agendamentos inválidos', () => {
    expect(() => dosesPerDay({ kind: 'INTERVAL', intervalHours: 0 })).toThrow();
    expect(() => dosesPerDay({ kind: 'FIXED_TIMES', times: [] })).toThrow();
    expect(() => dosesPerDay({ kind: 'FIXED_TIMES', times: ['08:00', '08:00'] })).toThrow('duplicado');
  });
});

describe('treatmentEndsAt', () => {
  it('contínuo não termina', () => {
    expect(treatmentEndsAt(continuousFixed)).toBeNull();
  });
  it('temporário termina startsAt + durationDays', () => {
    const plan: MedicationPlan = { ...continuousFixed, treatmentType: 'TEMPORARY', durationDays: 7 };
    expect(treatmentEndsAt(plan)).toEqual(at(2026, 12, 12, 7, 0));
  });
  it('temporário sem duração é inválido', () => {
    expect(() => treatmentEndsAt({ ...continuousFixed, treatmentType: 'TEMPORARY' })).toThrow('duração');
  });
});

describe('generateDoseTimes', () => {
  it('horários fixos: ordena e ignora horários antes do início', () => {
    const doses = generateDoseTimes(continuousFixed, at(2026, 12, 5), at(2026, 12, 7));
    expect(doses).toEqual([
      at(2026, 12, 5, 8),
      at(2026, 12, 5, 20),
      at(2026, 12, 6, 8),
      at(2026, 12, 6, 20),
    ]);
  });

  it('janela é [from, to) — exclui o limite final', () => {
    const doses = generateDoseTimes(continuousFixed, at(2026, 12, 6, 8), at(2026, 12, 6, 20));
    expect(doses).toEqual([at(2026, 12, 6, 8)]);
  });

  it('antibiótico 8/8h por 7 dias gera exatamente 21 doses', () => {
    const plan: MedicationPlan = {
      startsAt: at(2026, 12, 5, 14, 0),
      treatmentType: 'TEMPORARY',
      durationDays: 7,
      schedule: { kind: 'INTERVAL', intervalHours: 8 },
      doseAmount: 1,
    };
    const doses = generateDoseTimes(plan, at(2026, 12, 1), at(2027, 1, 1));
    expect(doses).toHaveLength(21);
    expect(doses[0]).toEqual(at(2026, 12, 5, 14));
    expect(doses[20]).toEqual(at(2026, 12, 12, 6));
  });

  it('horários fixos temporário: 7 dias 12/12h começando à noite = 14 doses', () => {
    const plan: MedicationPlan = {
      startsAt: at(2026, 12, 5, 20, 0),
      treatmentType: 'TEMPORARY',
      durationDays: 7,
      schedule: { kind: 'FIXED_TIMES', times: ['08:00', '20:00'] },
      doseAmount: 1,
    };
    const doses = generateDoseTimes(plan, at(2026, 12, 1), at(2027, 1, 1));
    expect(doses).toHaveLength(14);
    expect(doses[13]).toEqual(at(2026, 12, 12, 8));
  });

  it('intervalo: janela no meio do tratamento alinha com a âncora', () => {
    const plan: MedicationPlan = {
      startsAt: at(2026, 12, 1, 6, 0),
      treatmentType: 'CONTINUOUS',
      schedule: { kind: 'INTERVAL', intervalHours: 8 },
      doseAmount: 1,
    };
    const doses = generateDoseTimes(plan, at(2026, 12, 10, 7), at(2026, 12, 11));
    expect(doses).toEqual([at(2026, 12, 10, 14), at(2026, 12, 10, 22)]);
  });

  it('janela antes do início não gera doses', () => {
    expect(generateDoseTimes(continuousFixed, at(2026, 11, 1), at(2026, 12, 1))).toEqual([]);
  });

  it('janela vazia ou invertida não gera doses', () => {
    expect(generateDoseTimes(continuousFixed, at(2026, 12, 6), at(2026, 12, 6))).toEqual([]);
    expect(generateDoseTimes(continuousFixed, at(2026, 12, 7), at(2026, 12, 6))).toEqual([]);
  });
});
