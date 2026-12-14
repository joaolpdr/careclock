import { doseKey, indexDoses, isSameDose } from '../dose-identity';
import { firstDoseAt } from '../first-dose';
import { generateDoseTimes, treatmentEndsAt } from '../schedule';
import { stockForecast } from '../stock';
import { planTravel } from '../travel';
import type { MedicationPlan } from '../types';
import { addDaysInZone, instantAt, localDateIn, startOfLocalDate, wallKey } from '../zone';

const SP = 'America/Sao_Paulo';
const utc = (iso: string) => new Date(iso);
const plan = (over: Partial<MedicationPlan> = {}): MedicationPlan =>
  ({
    treatmentType: 'CONTINUOUS',
    startsAt: utc('2026-12-01T11:00:00Z'), // 08:00 em São Paulo
    schedule: { kind: 'FIXED_TIMES', times: ['08:00', '23:30'] },
    doseAmount: 1,
    timeZone: SP,
    ...over,
  }) as MedicationPlan;

// Os instantes são absolutos: estes testes valem com o aparelho em qualquer fuso (ver TZ no comando).
describe('fuso do paciente diferente do aparelho', () => {
  it('gera as doses no relógio do paciente', () => {
    expect(generateDoseTimes(plan(), utc('2026-12-05T03:00:00Z'), utc('2026-12-06T03:00:00Z'))).toEqual([
      utc('2026-12-05T11:00:00Z'),
      utc('2026-12-06T02:30:00Z'),
    ]);
  });

  it('a identidade da dose é igual para quem está em qualquer fuso', () => {
    const { schedule } = plan();
    expect(doseKey(schedule, utc('2026-12-06T02:30:00Z'), SP)).toBe('2026-12-05T23:30');
    expect(doseKey({ kind: 'INTERVAL' }, utc('2026-12-06T02:30:00Z'), SP)).toBe('2026-12-06T02:30Z');
  });

  it('1ª dose, estoque e fim do tratamento seguem o calendário do paciente', () => {
    const now = utc('2026-12-06T02:00:00Z'); // ainda dia 5, 23:00, em São Paulo
    expect(firstDoseAt(plan().schedule, now, undefined, SP)).toEqual(utc('2026-12-06T02:30:00Z'));
    expect(firstDoseAt({ kind: 'INTERVAL', intervalHours: 8 }, now, '20:00', SP)).toEqual(utc('2026-12-06T07:00:00Z'));
    expect(stockForecast(plan(), 1, now)).toMatchObject({ runsOutAt: utc('2026-12-06T11:00:00Z'), daysRemaining: 1, lowStockAlertOn: '2026-11-29' });
    expect(treatmentEndsAt(plan({ treatmentType: 'TEMPORARY', durationDays: 7 }))).toEqual(utc('2026-12-08T11:00:00Z'));
  });

  it('a viagem conta os dias do paciente', () => {
    const [item] = planTravel([{ id: '1', plan: plan(), stock: 10 }], { departureOn: '2026-12-10', returnOn: '2026-12-11', marginDays: 0 }, utc('2026-12-10T02:00:00Z'));
    expect(item).toMatchObject({ required: 4, projectedStockAtDeparture: 9 });
  });
});

describe('horário de verão', () => {
  const NY = 'America/New_York';
  it('mantém o horário de parede nas trocas', () => {
    const p = plan({ timeZone: NY, startsAt: utc('2026-03-01T13:00:00Z'), schedule: { kind: 'FIXED_TIMES', times: ['08:00'] } });
    expect(generateDoseTimes(p, utc('2026-03-07T05:00:00Z'), utc('2026-03-09T05:00:00Z'))).toEqual([utc('2026-03-07T13:00:00Z'), utc('2026-03-08T12:00:00Z')]);
    expect(addDaysInZone(utc('2026-03-07T13:00:00Z'), 1, NY)).toEqual(utc('2026-03-08T12:00:00Z'));
  });

  it('horário que não existe naquele dia passa para depois do salto', () => {
    expect(instantAt(2026, 2, 8, 150, NY)).toEqual(utc('2026-03-08T07:30:00Z')); // 02:30 vira 03:30
  });

  it('horário que acontece duas vezes gera uma dose só', () => {
    const p = plan({ timeZone: NY, startsAt: utc('2026-10-01T12:00:00Z'), schedule: { kind: 'FIXED_TIMES', times: ['01:30'] } });
    expect(generateDoseTimes(p, startOfLocalDate('2026-11-01', NY), startOfLocalDate('2026-11-02', NY))).toHaveLength(1);
  });

  it('sem fuso, vale o relógio do aparelho', () => {
    const at = new Date(2026, 11, 5, 8, 5);
    expect(wallKey(at, null)).toBe('2026-12-05T08:05');
    expect(localDateIn(at, undefined)).toBe('2026-12-05');
    expect(instantAt(2026, 11, 5, 485, null)).toEqual(at);
  });
});

describe('procurar o registro da dose', () => {
  const at = utc('2026-12-05T11:00:00Z');
  const fixed = { medicationId: 1, schedule: { kind: 'FIXED_TIMES' as const }, timeZone: SP };
  const record = { medicationId: 1, doseKey: '2026-12-05T08:00', scheduledAt: at };

  it('encontra pelo horário do paciente, mesmo que o instante gravado seja outro', () => {
    const moved = { ...record, scheduledAt: utc('2026-12-05T12:00:00Z') };
    expect(indexDoses([moved])(fixed, at)).toBe(moved);
    expect(indexDoses([moved])(fixed, utc('2026-12-05T13:00:00Z'))).toBeUndefined();
  });

  it('encontra pelo instante quando o paciente mudou de fuso, e prefere a mesma identidade', () => {
    const elsewhere = { ...fixed, timeZone: 'America/New_York' }; // a dose das 08:00 vira 06:00
    expect(isSameDose(record, elsewhere, at)).toBe(true);
    expect(indexDoses([record])(elsewhere, at)).toBe(record);
    const exact = { ...record, doseKey: '2026-12-05T06:00', scheduledAt: utc('2026-12-05T09:00:00Z') };
    expect(indexDoses([record, exact])(elsewhere, at)).toBe(exact);
  });

  it('encontra depois de trocar o tipo de horário e não mistura remédios', () => {
    const interval = { ...fixed, schedule: { kind: 'INTERVAL' as const } };
    expect(isSameDose(record, interval, at)).toBe(true);
    expect(isSameDose({ ...record, doseKey: '2026-12-05T11:00Z' }, fixed, at)).toBe(true);
    expect(indexDoses([record])({ ...fixed, medicationId: 2 }, at)).toBeUndefined();
  });
});
