import type { MedicationRow, PrescriptionRow, ProfileRow } from '@/db/schema';
import { wallKey } from '@/domain/zone';

import { MAX_PENDING_ALERTS, planAlerts } from '../alert-plan';
import { buildAlerts, countBeyondToday } from '../alerts';
import type { DoseRecord } from '../dose-records';
import { buildMedicationView } from '../medication-view';
import { MAX_PENDING_REMINDERS } from '../reminder-plan';

const at = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m);
const NOW = at(10, 12);

const med = (over: Partial<MedicationRow> = {}): MedicationRow =>
  ({
    id: 1,
    profileId: 1,
    name: 'Losartana',
    strength: null,
    unit: 'comprimido',
    archived: false,
    treatmentType: 'CONTINUOUS',
    prescriptionType: 'ISENTO',
    startsAt: at(1, 8),
    durationDays: null,
    scheduleKind: 'FIXED_TIMES',
    scheduleTimes: ['20:00'],
    intervalHours: null,
    doseAmount: 1,
    stockKnown: true,
    stockQuantity: 100,
    renewalLeadDays: 7,
    lowStockLeadDays: 7,
    createdAt: at(1, 7),
    ...over,
  }) as MedicationRow;

const rx = (issuedOn: string, validityDays = 30) => ({ id: 1, medicationId: 1, issuedOn, validityDays }) as PrescriptionRow;
const log = (over: Partial<DoseRecord>) =>
  ({ medicationId: 1, snoozedUntil: null, doseKey: wallKey(over.scheduledAt!, null), ...over }) as DoseRecord;

const view = (m: MedicationRow, p?: PrescriptionRow, now = NOW) =>
  buildMedicationView(m, new Map([[1, { id: 1, isOwner: true } as ProfileRow]]), p ? new Map([[m.id, { ...p, medicationId: m.id }]]) : new Map(), now);
// Ontem às 20h já resolvida, para isolar os outros grupos.
const taken = (id = 1) => log({ medicationId: id, scheduledAt: at(9, 20), status: 'TAKEN' });
const alertsFor = (m: MedicationRow, p?: PrescriptionRow, logs: DoseRecord[] = [taken(m.id)], now = NOW) =>
  buildAlerts([view(m, p, now)], logs, now, 30);

describe('receitas', () => {
  const simple = med({ prescriptionType: 'SIMPLES' });

  it('avisa a partir do dia do alerta e vira vencida no dia do vencimento', () => {
    expect(alertsFor(simple, rx('2026-11-18')).prescriptions).toEqual([]); // vence em 8 dias
    expect(alertsFor(simple, rx('2026-11-17')).prescriptions[0]).toMatchObject({ expired: false, daysLeft: 7 });
    expect(alertsFor(simple, rx('2026-11-11')).prescriptions[0]).toMatchObject({ expired: false, daysLeft: 1 });
    expect(alertsFor(simple, rx('2026-11-10')).prescriptions[0]).toMatchObject({ expired: true, daysLeft: 0 });
  });

  it('a vencida vem primeiro', () => {
    const a = view(med({ id: 1, name: 'A', prescriptionType: 'SIMPLES' }), rx('2026-11-13'));
    const b = view(med({ id: 2, name: 'B', prescriptionType: 'SIMPLES' }), rx('2026-11-01'));
    expect(buildAlerts([a, b], [], NOW, 30).prescriptions.map((p) => p.view.med.id)).toEqual([2, 1]);
  });

  it('não cobra receita de remédio isento nem de tratamento com estoque até o fim', () => {
    expect(alertsFor(med(), rx('2026-11-01')).prescriptions).toEqual([]);
    const antibiotic = med({ prescriptionType: 'ANTIMICROBIANO', treatmentType: 'TEMPORARY', durationDays: 20 });
    expect(alertsFor(antibiotic, rx('2026-12-01', 5)).prescriptions).toEqual([]);
    expect(alertsFor({ ...antibiotic, stockQuantity: 3 }, rx('2026-12-01', 5)).prescriptions).toHaveLength(1);
  });
});

describe('estoque', () => {
  it('respeita a antecedência e distingue o que acabou', () => {
    expect(alertsFor(med({ stockQuantity: 8 })).stock).toEqual([]);
    expect(alertsFor(med({ stockQuantity: 7 })).stock[0]).toMatchObject({ empty: false, daysLeft: 7 });
    expect(alertsFor(med({ stockQuantity: 0 })).stock[0]).toMatchObject({ empty: true, daysLeft: 0 });
  });

  it('o que acabou vem antes do que acaba hoje', () => {
    const today = view(med({ id: 1, name: 'A', stockQuantity: 1, scheduleTimes: ['18:00', '20:00'] }));
    const empty = view(med({ id: 2, name: 'B', stockQuantity: 0 }));
    expect(buildAlerts([today, empty], [], NOW, 30).stock.map((s) => [s.view.med.id, s.empty, s.daysLeft])).toEqual([
      [2, true, 0],
      [1, false, 0],
    ]);
  });
});

describe('doses', () => {
  const morning = med({ scheduleTimes: ['08:00'] });

  it('separa a atrasada de hoje da esquecida de ontem e não olha mais para trás', () => {
    expect(alertsFor(morning, undefined, []).doses.map((d) => [d.status, d.scheduledAt, d.isToday])).toEqual([
      ['late', at(10, 8), true],
      ['missed', at(9, 8), false],
    ]);
  });

  it('usa a tolerância: 29 min ainda não, 30 min sim', () => {
    const yesterday = [log({ scheduledAt: at(9, 8), status: 'TAKEN' })];
    expect(alertsFor(morning, undefined, yesterday, at(10, 8, 29)).doses).toEqual([]);
    expect(alertsFor(morning, undefined, yesterday, at(10, 8, 30)).doses).toHaveLength(1);
  });

  it('ignora registradas e adiadas que ainda não venceram', () => {
    const logs = [
      log({ scheduledAt: at(9, 8), status: 'SKIPPED' }),
      log({ scheduledAt: at(10, 8), status: 'SNOOZED', snoozedUntil: at(10, 12, 10) }),
    ];
    expect(alertsFor(morning, undefined, logs).doses).toEqual([]);
  });

  it('não chama de esquecida a dose anterior ao cadastro', () => {
    expect(alertsFor(med({ scheduleTimes: ['08:00', '20:00'], createdAt: at(9, 10) }), undefined, []).doses.map((d) => d.scheduledAt)).toEqual([
      at(10, 8),
      at(9, 20),
    ]);
  });

  it('a tela Hoje não conta de novo as doses de hoje', () => {
    const alerts = alertsFor(morning, undefined, []);
    expect(alerts.total).toBe(2);
    expect(countBeyondToday(alerts)).toBe(1);
  });
});

describe('cadastro incompleto e tratamentos', () => {
  it('junta receita e estoque que faltam em um alerta só', () => {
    const alerts = alertsFor(med({ prescriptionType: 'SIMPLES', stockKnown: false, stockQuantity: 0 }));
    expect(alerts.incomplete).toHaveLength(1);
    expect(alerts.incomplete[0]).toMatchObject({ missingPrescription: true, missingStock: true });
    expect(alerts.stock).toEqual([]);
  });

  it('avisa nos últimos 5 dias, contando hoje', () => {
    // Começa dia 1 às 8h com dose às 20h: a última é na véspera do fim.
    const lasting = (durationDays: number) => alertsFor(med({ treatmentType: 'TEMPORARY', durationDays })).treatments;
    expect(lasting(15)).toEqual([]); // última dia 15, em 5 dias
    expect(lasting(14)[0]).toMatchObject({ lastDay: '2026-12-14', daysLeft: 4 });
    expect(lasting(10)[0]).toMatchObject({ lastDay: '2026-12-10', daysLeft: 0 });
  });

  it('tratamento terminado ou encerrado não gera nada', () => {
    const broken = { prescriptionType: 'SIMPLES', stockKnown: false } as const;
    expect(alertsFor(med({ ...broken, treatmentType: 'TEMPORARY', durationDays: 9 }), undefined, []).total).toBe(0);
    expect(alertsFor(med({ ...broken, archived: true }), undefined, []).total).toBe(0);
  });
});

describe('planAlerts', () => {
  const simple = med({ prescriptionType: 'SIMPLES' });

  it('agenda às 9h no dia do alerta, no vencimento e no dia do estoque baixo', () => {
    const plan = planAlerts([view({ ...simple, stockQuantity: 10 }, rx('2026-11-19'))], NOW);
    // vence dia 19, aviso dia 12; estoque cobre até 19, acaba dia 20, aviso dia 13.
    expect(plan).toEqual([
      { id: 'alert-renewal-1', at: at(12, 9), reason: 'renewal', medicationId: 1, daysLeft: 7 },
      { id: 'alert-stock-1', at: at(13, 9), reason: 'stock', medicationId: 1, daysLeft: 7 },
      { id: 'alert-expired-1', at: at(19, 9), reason: 'expired', medicationId: 1, daysLeft: 0 },
    ]);
  });

  it('não notifica o que já passou, nem no mesmo dia depois das 9h', () => {
    const p = rx('2026-11-17'); // aviso hoje, vence dia 17
    const reasons = (now: Date) => planAlerts([view(simple, p, now)], now).map((a) => a.reason);
    expect(reasons(at(10, 8, 59))).toContain('renewal');
    expect(reasons(at(10, 9))).not.toContain('renewal');
    expect(planAlerts([view({ ...simple, stockQuantity: 0 }, rx('2026-10-01'))], NOW)).toEqual([]);
  });

  it('sem antecedência, só avisa no vencimento', () => {
    const plan = planAlerts([view({ ...simple, renewalLeadDays: 0 }, rx('2026-11-19'))], NOW);
    expect(plan.filter((a) => a.reason !== 'stock').map((a) => a.reason)).toEqual(['expired']);
  });

  it('não avisa depois do fim do tratamento', () => {
    const short = { ...simple, treatmentType: 'TEMPORARY' as const, durationDays: 15, stockQuantity: 2 };
    expect(planAlerts([view(short, rx('2026-11-19'))], NOW).map((a) => a.reason)).toEqual(['renewal']);
  });

  it('cabe na cota do iOS, mantendo os mais próximos', () => {
    const views = Array.from({ length: 12 }, (_, i) => view(med({ id: i + 1, stockQuantity: 10 + i })));
    const plan = planAlerts(views, NOW);
    expect(plan).toHaveLength(MAX_PENDING_ALERTS);
    expect(plan[0].medicationId).toBe(1);
    expect(MAX_PENDING_ALERTS + MAX_PENDING_REMINDERS).toBeLessThanOrEqual(64);
  });
});
