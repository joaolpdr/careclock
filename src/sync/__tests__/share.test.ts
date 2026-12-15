import { eq } from 'drizzle-orm';

import { createTestDatabase } from '@/db/__tests__/test-db';
import { createDoseLogRepository } from '@/db/repositories/dose-logs';
import { createMedicationRepository, type MedicationInput } from '@/db/repositories/medications';
import { createPrescriptionRepository } from '@/db/repositories/prescriptions';
import { createProfileRepository } from '@/db/repositories/profiles';
import { doseLogs, outbox, stockMovements, syncPatients } from '@/db/schema';
import type { AppDatabase } from '@/db/types';
import { foldStock, type StockMovement } from '@/domain/stock-ledger';

import { syncStateOf } from '../outbox';
import { startSync } from '../share';
import type { Operation } from '../types';

const ZONE = 'America/Sao_Paulo';
const HOUR = 3_600_000;
const start = new Date('2026-12-01T09:00:00Z');
const dose = (n: number) => new Date(start.getTime() + n * 12 * HOUR);

let db: AppDatabase;
let people: ReturnType<typeof createProfileRepository>;
let meds: ReturnType<typeof createMedicationRepository>;
let doses: ReturnType<typeof createDoseLogRepository>;
let patientId: number;

beforeEach(async () => {
  db = await createTestDatabase();
  people = createProfileRepository(db);
  meds = createMedicationRepository(db);
  doses = createDoseLogRepository(db);
  patientId = people.createOwner({ name: 'João' }).id;
});

const newMedication = (input: Partial<MedicationInput> = {}) =>
  meds.create({
    profileId: patientId,
    name: 'Losartana',
    unit: 'comprimido',
    treatmentType: 'CONTINUOUS',
    prescriptionType: 'SIMPLES',
    startsAt: start,
    schedule: { kind: 'INTERVAL', intervalHours: 12 },
    doseAmount: 1,
    stockQuantity: 10,
    ...input,
  });

const queue = (): Operation[] => db.select().from(outbox).orderBy(outbox.id).all().map((r) => r.operation);
const share = () => startSync(db, patientId, ' João ', ZONE);
/** Como a migração deixou os registros de antes dos movimentos: o desconto já está na contagem. */
const makeOld = (uid: string) => {
  const log = db.select().from(doseLogs).where(eq(doseLogs.uid, uid)).get()!;
  db.delete(stockMovements).where(eq(stockMovements.uid, log.stockUid!)).run();
  db.update(doseLogs).set({ stockUid: null, stockClock: null }).where(eq(doseLogs.uid, uid)).run();
};

/** Estoque que o servidor terá depois de receber a fila. */
function serverStock(medicationUid: string) {
  const movements = queue().flatMap((o): StockMovement[] => {
    if (o.fn === 'add_stock_movement' && o.args.p_medication === medicationUid)
      return [{ uid: o.args.p_id, kind: o.args.p_kind, amount: o.args.p_amount, clock: o.args.p_clock }];
    if (o.fn === 'record_dose' && o.args.p_medication === medicationUid && o.args.p_movement_id)
      return [{ uid: o.args.p_movement_id, kind: 'DOSE', amount: -o.args.p_amount, clock: o.args.p_clock! }];
    return [];
  });
  return foldStock(movements);
}

const localStock = (id: number) => {
  const { stockQuantity, stockKnown } = meds.get(id)!;
  return { quantity: stockQuantity, known: stockKnown };
};

describe('primeira carga', () => {
  it('envia paciente, remédios, receitas, estoque e doses, nesta ordem, e fixa o fuso', () => {
    const med = newMedication();
    const rx = createPrescriptionRepository(db).add({ medicationId: med.id, issuedOn: '2026-12-01', validityDays: 30, photoUri: 'receitas/1.jpg' });
    meds.addStock(med.id, 30);
    const taken = doses.record(med.id, dose(0), 'TAKEN', dose(0));
    const skipped = doses.record(med.id, dose(1), 'SKIPPED', dose(1));
    share();

    const patient = people.get(patientId)!;
    expect([patient.timeZone, meds.get(med.id)!.timeZone]).toEqual([ZONE, ZONE]);
    expect(syncStateOf(db, patient.uid)).toEqual({ patientUid: patient.uid, memberUid: null, role: 'PRINCIPAL', cursor: 0, isSelf: false });
    const sent = queue();
    expect(sent.map((o) => o.fn)).toEqual([
      'create_patient', 'save_medication', 'add_prescription', 'add_stock_movement', 'add_stock_movement', 'record_dose', 'record_dose',
    ]);
    expect(sent[0].args).toEqual({
      p_id: patient.uid,
      p_display_name: 'João',
      p_data: { name: 'João', relationship: null, birth_date: null, color: null, time_zone: ZONE },
      p_is_self: true, // o titular é o paciente "eu" da conta
    });
    expect(sent[2].args).toMatchObject({ p_photo_path: `${patient.uid}/${rx.uid}.jpg` });
    expect(sent[5].args).toMatchObject({ p_id: taken.uid, p_movement_id: taken.stockUid, p_clock: taken.stockClock, p_offline: true });
    expect(sent[6].args).toMatchObject({ p_id: skipped.uid, p_movement_id: null, p_offline: true });
    expect(serverStock(med.uid)).toEqual({ quantity: 39, known: true });
  });

  it('dependente vai sem p_is_self', () => {
    const son = people.createDependent({ name: 'Pedro' });
    startSync(db, son.id, 'João', ZONE);
    const [create] = queue();
    expect(create.fn).toBe('create_patient');
    expect(create.args).not.toHaveProperty('p_is_self');
  });

  it('repetir não faz nada e o fuso já fixado é mantido', () => {
    people.setTimeZone(patientId, 'Europe/Lisbon');
    share();
    const before = queue();
    startSync(db, patientId, 'Outro', ZONE);
    expect(queue()).toEqual(before);
    expect(people.get(patientId)!.timeZone).toBe('Europe/Lisbon');
  });

  it('registros antigos sobem sem desconto e o estoque não muda', () => {
    const med = newMedication();
    const old = doses.record(med.id, dose(0), 'TAKEN', dose(0));
    makeOld(old.uid);
    meds.update(med.id, { stockQuantity: 7 });
    doses.record(med.id, dose(1), 'TAKEN', dose(1));
    const before = localStock(med.id);
    share();
    expect(queue().find((o) => o.fn === 'record_dose' && o.args.p_id === old.uid)!.args).toMatchObject({ p_movement_id: null, p_clock: null });
    expect(localStock(med.id)).toEqual(before);
    expect(serverStock(med.uid)).toEqual(before);
    expect(queue().filter((o) => o.fn === 'add_stock_movement')).toHaveLength(2); // sem contagem extra
  });

  it('se o que sobe não dá o estoque atual, uma contagem acerta a diferença nos dois lados', () => {
    const med = newMedication();
    const old = doses.record(med.id, dose(0), 'TAKEN', dose(0));
    db.update(doseLogs).set({ stockUid: null, stockClock: null }).where(eq(doseLogs.uid, old.uid)).run(); // o desconto fica solto
    share();
    const count = db.select().from(stockMovements).orderBy(stockMovements.clock).all().at(-1)!;
    expect(queue().filter((o) => o.fn === 'add_stock_movement').at(-1)!.args).toEqual({
      p_id: count.uid, p_medication: med.uid, p_kind: 'COUNT', p_amount: 9, p_clock: count.clock,
    });
    expect([localStock(med.id), serverStock(med.uid)]).toEqual([{ quantity: 9, known: true }, { quantity: 9, known: true }]);
  });

  it('dois registros que o servidor considera a mesma dose: o segundo vira conflito e o estoque é acertado', () => {
    const med = newMedication();
    doses.record(med.id, dose(0), 'TAKEN', dose(0));
    const twin = doses.record(med.id, dose(1), 'TAKEN', dose(1));
    db.update(doseLogs).set({ scheduledAt: dose(0) }).where(eq(doseLogs.uid, twin.uid)).run();
    share();
    expect(queue().filter((o) => o.fn === 'add_stock_movement').at(-1)!.args).toMatchObject({ p_kind: 'COUNT', p_amount: 8 });
    expect(localStock(med.id).quantity).toBe(8);
  });

  it('doses desfeitas e corrigidas não mudam o estoque; desconhecido continua desconhecido', () => {
    const med = newMedication();
    const unknown = newMedication({ stockQuantity: 0, stockKnown: false });
    for (const m of [med, unknown]) {
      doses.record(m.id, dose(0), 'TAKEN', dose(0));
      doses.undo(m.id, dose(0));
      doses.record(m.id, dose(1), 'TAKEN', dose(1));
      doses.record(m.id, dose(1), 'SKIPPED', dose(1));
      doses.record(m.id, dose(1), 'TAKEN', dose(1));
    }
    share();
    expect(serverStock(med.uid)).toEqual({ quantity: 9, known: true });
    expect(localStock(med.id)).toEqual({ quantity: 9, known: true });
    expect([serverStock(unknown.uid), localStock(unknown.id)]).toEqual([{ quantity: 0, known: false }, { quantity: 0, known: false }]);
  });

  it('dado acima do limite do servidor: avisa qual remédio e continua só local', () => {
    newMedication({ name: 'Dipirona', instructions: 'x'.repeat(2001) });
    expect(share).toThrow('Dipirona: Instruções: use no máximo 2000');
    expect(() => startSync(db, patientId, '  ', ZONE)).toThrow('Informe o seu nome');
    expect(() => startSync(db, 999, 'João', ZONE)).toThrow('não encontrado');
    expect([queue(), db.select().from(syncPatients).all(), people.get(patientId)!.timeZone]).toEqual([[], [], null]);
  });

  it('aguenta milhares de doses', () => {
    const med = newMedication({ stockQuantity: 10_000 });
    const total = 5000;
    const rows = Array.from({ length: total }, (_, i) => ({
      medicationId: med.id, doseKey: `${dose(i).toISOString().slice(0, 16)}Z`, scheduledAt: dose(i), recordedAt: dose(i), takenAt: dose(i), status: 'TAKEN' as const, amount: 1,
    }));
    for (let i = 0; i < total; i += 500) db.insert(doseLogs).values(rows.slice(i, i + 500)).run();
    const began = performance.now();
    share();
    expect(performance.now() - began).toBeLessThan(3000);
    expect(queue()).toHaveLength(total + 3);
    expect(serverStock(med.uid)).toEqual(localStock(med.id));
  });
});
