import type { MedicationRow, PrescriptionRow, ProfileRow, TripRow } from '@/db/schema';

import {
  buildTripView,
  itemQuantity,
  joinNames,
  pendingLabel,
  pendingSummary,
  prescriptionText,
  splitTrips,
  stockText,
  tripDates,
  tripPeople,
  tripPhase,
  tripShareText,
  validateTripForm,
  type TripForm,
  type TripSources,
} from '../trip-view';

const at = (d: number, h = 0) => new Date(2026, 11, d, h);
const now = at(10, 12);

const trip = (over: Partial<TripRow> = {}): TripRow =>
  ({ id: 1, destination: 'Florianópolis', departureOn: '2026-12-20', returnOn: '2026-12-29', marginDays: 2, createdAt: now, ...over }) as TripRow;

const joao = { id: 1, name: 'João', isOwner: true } as ProfileRow;
const maria = { id: 2, name: 'Maria', isOwner: false } as ProfileRow;

const med = (over: Partial<MedicationRow> = {}): MedicationRow =>
  ({
    id: 1,
    profileId: 1,
    name: 'Losartana',
    strength: '50 mg',
    unit: 'comprimido',
    treatmentType: 'CONTINUOUS',
    prescriptionType: 'SIMPLES',
    startsAt: at(1, 8),
    durationDays: null,
    scheduleKind: 'FIXED_TIMES',
    scheduleTimes: ['08:00'],
    intervalHours: null,
    doseAmount: 1,
    stockQuantity: 100,
    stockKnown: true,
    unitsPerPackage: 30,
    renewalLeadDays: 7,
    ...over,
  }) as MedicationRow;

/** Receita cujo primeiro dia sem validade é `day` de dezembro. */
const rxUntil = (day: number, medicationId = 1): PrescriptionRow =>
  ({ id: day, medicationId, issuedOn: '2026-12-01', validityDays: day - 1 }) as PrescriptionRow;

const sources = (over: Partial<TripSources> = {}): TripSources => ({
  profiles: [joao, maria],
  medications: [med()],
  prescriptions: [rxUntil(31)],
  tripProfiles: [{ tripId: 1, profileId: 1 }],
  tripPacked: [],
  ...over,
});

describe('tripPhase', () => {
  it('conta o dia da ida e o da volta como em andamento', () => {
    expect(tripPhase(trip(), '2026-12-19')).toBe('UPCOMING');
    expect(tripPhase(trip(), '2026-12-20')).toBe('ONGOING');
    expect(tripPhase(trip(), '2026-12-29')).toBe('ONGOING');
    expect(tripPhase(trip(), '2026-12-30')).toBe('PAST');
  });
});

describe('buildTripView', () => {
  it('calcula quantidade, caixas e dias', () => {
    const view = buildTripView(trip(), sources(), now);
    expect(view).toMatchObject({ phase: 'UPCOMING', days: 10, packedCount: 0, hasControlled: false });
    expect(view.items).toHaveLength(1);
    // 12 doses; até a partida saem 9 (11 a 19/12).
    expect(view.items[0]).toMatchObject({ required: 12, packages: 1, stock: { kind: 'KNOWN', available: 91, shortfall: 0 } });
    expect(view.pending.total).toBe(0);
  });

  it('aponta a falta na fronteira exata do estoque', () => {
    const shortfall = (stockQuantity: number) =>
      buildTripView(trip(), sources({ medications: [med({ stockQuantity })] }), now).items[0].stock;
    expect(shortfall(21)).toEqual({ kind: 'KNOWN', available: 12, shortfall: 0 });
    expect(shortfall(20)).toEqual({ kind: 'KNOWN', available: 11, shortfall: 1 });
  });

  it('só considera quem vai e só a mala desta viagem', () => {
    const data = sources({
      medications: [med(), med({ id: 2, profileId: 2 })],
      tripProfiles: [
        { tripId: 1, profileId: 2 },
        { tripId: 9, profileId: 1 },
      ],
      tripPacked: [
        { tripId: 1, medicationId: 2 },
        { tripId: 1, medicationId: 1 }, // saiu da viagem: não conta
        { tripId: 9, medicationId: 1 },
      ],
    });
    const view = buildTripView(trip(), data, now);
    expect(view.items.map((i) => [i.med.id, i.packed])).toEqual([[2, true]]);
    expect(view.packedCount).toBe(1);
  });

  it('estoque não informado é pendência, mas não vira falta', () => {
    const view = buildTripView(trip(), sources({ medications: [med({ stockKnown: false, stockQuantity: 0 })] }), now);
    expect(view.items[0].stock).toEqual({ kind: 'UNKNOWN' });
    expect(view.pending).toEqual({ shortages: 0, prescriptions: 0, unknownStock: 1, total: 1 });
  });

  it('tratamento que termina antes da ida fica fora', () => {
    const data = sources({ medications: [med({ treatmentType: 'TEMPORARY', durationDays: 5 })] });
    expect(buildTripView(trip(), data, now).items).toEqual([]);
  });

  describe('receita', () => {
    const issue = (day: number, over: Partial<MedicationRow> = {}) =>
      buildTripView(trip(), sources({ medications: [med(over)], prescriptions: [rxUntil(day)] }), now).items[0].prescriptionIssue;

    it('compara o primeiro dia sem validade com a ida e a volta', () => {
      expect(issue(10)?.kind).toBe('EXPIRED');
      expect(issue(11)?.kind).toBe('BEFORE');
      expect(issue(20)?.kind).toBe('BEFORE'); // no dia da ida já não vale
      expect(issue(21)?.kind).toBe('DURING');
      expect(issue(29)).toEqual({ kind: 'DURING', expiresOn: '2026-12-29' });
      expect(issue(30)).toBeNull(); // vale até o dia da volta
    });

    it('usa a receita mais recente', () => {
      const data = sources({ prescriptions: [rxUntil(31), rxUntil(11)] });
      expect(buildTripView(trip(), data, now).items[0].prescriptionIssue).toBeNull();
    });

    it('ignora remédio isento e tratamento que termina com a receita válida', () => {
      expect(issue(21, { prescriptionType: 'ISENTO' })).toBeNull();
      // 1/12 08:00 + 21 dias = termina 22/12 08:00
      expect(issue(23, { treatmentType: 'TEMPORARY', durationDays: 21 })).toBeNull();
      expect(issue(22, { treatmentType: 'TEMPORARY', durationDays: 21 })?.kind).toBe('DURING');
    });

    it('sem receita cadastrada avisa sem afirmar que vence', () => {
      const view = buildTripView(trip(), sources({ prescriptions: [] }), now);
      expect(view.items[0]).toMatchObject({ missingPrescription: true, prescriptionIssue: null });
      expect(view.pending.total).toBe(0);
    });
  });

  it('em andamento conta só de agora até a volta, sem falta falsa', () => {
    // 25/12 12:00 → doses de 26/12 a 31/12 (margem de 2 dias) = 6.
    const view = buildTripView(trip(), sources({ medications: [med({ stockQuantity: 6 })] }), at(25, 12));
    expect(view.phase).toBe('ONGOING');
    expect(view.items[0]).toMatchObject({ required: 6, stock: { available: 6, shortfall: 0 } });
    const short = buildTripView(trip(), sources({ medications: [med({ stockQuantity: 5 })] }), at(25, 12));
    expect(short.items[0].stock).toMatchObject({ shortfall: 1 });
  });

  it('passada não tem cálculo nem pendência, só o que foi na mala', () => {
    const data = sources({ medications: [med({ stockQuantity: 0 })], prescriptions: [rxUntil(21)], tripPacked: [{ tripId: 1, medicationId: 1 }] });
    const view = buildTripView(trip(), data, new Date(2027, 0, 5));
    expect(view).toMatchObject({ phase: 'PAST', items: [], pending: { total: 0 } });
    expect(view.packedMeds.map((m) => m.name)).toEqual(['Losartana']);
  });
});

describe('splitTrips', () => {
  it('em andamento entra nas próximas e as passadas vêm da mais recente', () => {
    const make = (id: number, departureOn: string, returnOn: string) => trip({ id, departureOn, returnOn });
    const { next, past } = splitTrips(
      [make(1, '2026-11-01', '2026-11-05'), make(2, '2027-01-02', '2027-01-03'), make(3, '2026-12-08', '2026-12-10'), make(4, '2026-12-01', '2026-12-09')],
      '2026-12-10',
    );
    expect(next.map((t) => t.id)).toEqual([3, 2]);
    expect(past.map((t) => t.id)).toEqual([4, 1]);
  });
});

describe('textos', () => {
  it('nomes e datas', () => {
    expect(joinNames(['Você', 'Maria', 'Ana'])).toBe('Você, Maria e Ana');
    expect(tripPeople({ people: [joao, maria] })).toBe('Você e Maria');
    expect(tripDates(trip(), '2026-12-10')).toBe('20/12 a 29/12');
    expect(tripDates(trip({ returnOn: '2027-01-02' }), '2026-12-10')).toBe('20/12/2026 a 02/01/2027');
    expect(tripDates(trip({ returnOn: '2026-12-20' }), '2026-12-10')).toBe('20/12');
  });

  it('estoque, receita e quantidade', () => {
    expect(stockText({ kind: 'KNOWN', available: 0, shortfall: 24 }, 'UPCOMING')).toBe('Faltam 24: na partida você terá 0');
    expect(stockText({ kind: 'KNOWN', available: 5, shortfall: 1 }, 'ONGOING')).toBe('Falta 1: você tem 5 agora');
    expect(stockText({ kind: 'UNKNOWN' }, 'UPCOMING')).toBe('Estoque não informado');
    expect(prescriptionText({ kind: 'BEFORE', expiresOn: '2026-12-20' }, trip())).toBe('Receita vence no dia da ida (20/12)');
    expect(itemQuantity({ med: med(), required: 31, packages: 2 })).toBe('31 comprimidos · 2 caixas');
    expect(itemQuantity({ med: med({ unit: 'ml' }), required: 5, packages: null })).toBe('5 ml');
  });

  it('resumo das pendências', () => {
    const pending = { shortages: 1, prescriptions: 2, unknownStock: 1, total: 4 };
    expect(pendingLabel(pending)).toBe('4 pendências');
    expect(pendingSummary(pending)).toBe(
      '1 remédio sem estoque suficiente · 2 receitas não valem até a volta · 1 remédio com estoque não informado',
    );
  });

  it('texto para compartilhar, agrupado por pessoa', () => {
    const data = sources({
      medications: [med(), med({ id: 2, profileId: 2, name: 'Clonazepam', strength: '2 mg', prescriptionType: 'CONTROLE_ESPECIAL', stockQuantity: 9 })],
      prescriptions: [rxUntil(31, 1), rxUntil(15, 2)],
      tripProfiles: [
        { tripId: 1, profileId: 1 },
        { tripId: 1, profileId: 2 },
      ],
      tripPacked: [{ tripId: 1, medicationId: 1 }],
    });
    expect(tripShareText(buildTripView(trip(), data, now))).toBe(
      [
        'Remédios da viagem: Florianópolis',
        '20/12/2026 a 29/12/2026 (10 dias + 2 dias de margem)',
        '',
        'João',
        '[x] Losartana 50 mg: 12 comprimidos · 1 caixa',
        '',
        'Maria',
        '[ ] Clonazepam 2 mg: 12 comprimidos · 1 caixa',
        '    Falta comprar 12 comprimidos',
        '    Receita vence antes da viagem (15/12)',
        '',
        'Controle especial: leve a receita (ou uma cópia) na bagagem de mão.',
      ].join('\n'),
    );
  });
});

describe('validateTripForm', () => {
  const form = (over: Partial<TripForm> = {}): TripForm => ({
    destination: '',
    departure: '20/12/2026',
    return: '29/12/2026',
    profileIds: [1],
    marginDays: 2,
    ...over,
  });
  const errors = (over: Partial<TripForm>, editing = false) => validateTripForm(form(over), '2026-12-10', editing).errors;

  it('aceita ida hoje e volta no mesmo dia', () => {
    expect(errors({ departure: '10/12/2026', return: '10/12/2026' })).toEqual({});
    expect(validateTripForm(form(), '2026-12-10', false)).toMatchObject({ departureOn: '2026-12-20', returnOn: '2026-12-29' });
  });

  it('ida passada só vale ao editar', () => {
    expect(errors({ departure: '09/12/2026' })).toHaveProperty('departure');
    expect(errors({ departure: '09/12/2026' }, true)).toEqual({});
  });

  it('recusa volta antes da ida, data inexistente, ano absurdo e ninguém escolhido', () => {
    expect(errors({ return: '19/12/2026' })).toHaveProperty('return');
    expect(errors({ departure: '31/02/2027' })).toHaveProperty('departure');
    expect(errors({ return: '29/12/2926' })).toHaveProperty('return');
    expect(errors({ profileIds: [] })).toHaveProperty('profiles');
  });
});
