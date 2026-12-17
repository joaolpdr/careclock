import { eq } from 'drizzle-orm';

import { createTestDatabase } from '@/db/__tests__/test-db';
import { createDoseLogRepository } from '@/db/repositories/dose-logs';
import { createMedicationRepository } from '@/db/repositories/medications';
import { createPrescriptionRepository } from '@/db/repositories/prescriptions';
import { createProfileRepository } from '@/db/repositories/profiles';
import { doseLogs, medications, outbox, prescriptions, profiles, stockMovements, syncPatients } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

import { dropUnsentDose, enqueue, hasPending, syncStateOf } from '../outbox';
import type { Operation, Role } from '../types';

const ZONE = 'America/Sao_Paulo';
const at = (iso: string) => new Date(`2026-12-${iso}:00Z`);
const DOSE = at('05T09:00');
const UUID = /^[0-9a-f-]{36}$/;

let db: AppDatabase;
let people: ReturnType<typeof createProfileRepository>;
let meds: ReturnType<typeof createMedicationRepository>;
let rx: ReturnType<typeof createPrescriptionRepository>;
let doses: ReturnType<typeof createDoseLogRepository>;

beforeEach(async () => {
  db = await createTestDatabase();
  people = createProfileRepository(db);
  meds = createMedicationRepository(db);
  rx = createPrescriptionRepository(db);
  doses = createDoseLogRepository(db);
});

const queue = (): Operation[] => db.select().from(outbox).orderBy(outbox.id).all().map((r) => r.operation);
const clearQueue = () => void db.delete(outbox).run();
/** Como se a fila tivesse sido enviada, mas a resposta ainda não tivesse chegado. */
const markAttempted = () => void db.update(outbox).set({ attempts: 1 }).run();

function syncedPatient(role: Role = 'PRINCIPAL') {
  const patient = people.createDependent({ name: 'Maria', relationship: 'mãe' });
  people.setTimeZone(patient.id, ZONE);
  db.insert(syncPatients).values({ patientUid: patient.uid, memberUid: 'membro', role }).run();
  return patient;
}

const newMedication = (profileId: number, stockQuantity = 10) =>
  meds.create({
    profileId,
    name: 'Losartana',
    strength: '   ',
    unit: 'comprimido',
    treatmentType: 'CONTINUOUS',
    prescriptionType: 'SIMPLES',
    startsAt: at('01T09:00'),
    schedule: { kind: 'FIXED_TIMES', times: ['18:00', '06:00'] },
    doseAmount: 1,
    stockQuantity,
  });

/** Paciente sincronizado com um remédio e a fila já vazia. */
function synced(stockQuantity?: number, role?: Role) {
  const patient = syncedPatient(role);
  const med = newMedication(patient.id, stockQuantity);
  clearQueue();
  return { patient, med };
}

const stock = (id: number) => meds.get(id)!.stockQuantity;

describe('remédio', () => {
  it('criar envia todos os campos e, à parte, a contagem com o mesmo uid e relógio do movimento', () => {
    const patient = syncedPatient();
    const med = newMedication(patient.id);
    const [movement] = db.select().from(stockMovements).all();
    expect(queue()).toEqual([
      {
        fn: 'save_medication',
        args: {
          p_patient: patient.uid,
          p_id: med.uid,
          p_data: {
            name: 'Losartana',
            active_ingredient: null,
            catalog_id: null,
            strength: null,
            unit: 'comprimido',
            treatment_type: 'CONTINUOUS',
            prescription_type: 'SIMPLES',
            starts_at: '2026-12-01T09:00:00.000Z',
            duration_days: null,
            schedule_kind: 'FIXED_TIMES',
            schedule_times: ['06:00', '18:00'],
            interval_hours: null,
            dose_amount: 1,
            units_per_package: null,
            low_stock_lead_days: 7,
            renewal_lead_days: 7,
            instructions: null,
            archived: false,
            ended_on: null,
          },
        },
      },
      { fn: 'add_stock_movement', args: { p_id: movement.uid, p_medication: med.uid, p_kind: 'COUNT', p_amount: 10, p_clock: movement.clock } },
    ]);
  });

  it('alterar envia só o que mudou; sem mudança real não envia nada', () => {
    const { patient, med } = synced();
    meds.update(med.id, {
      name: 'Losartana',
      strength: null,
      startsAt: new Date(med.startsAt),
      schedule: { kind: 'FIXED_TIMES', times: ['06:00', '18:00'] },
      stockQuantity: 10,
    });
    expect(queue()).toEqual([]);
    expect(hasPending(db, patient.uid)).toBe(false);

    meds.update(med.id, { doseAmount: 2, schedule: { kind: 'INTERVAL', intervalHours: 8 } });
    meds.update(med.id, { stockQuantity: 4 });
    expect(queue()).toEqual([
      {
        fn: 'save_medication',
        args: { p_patient: patient.uid, p_id: med.uid, p_data: { dose_amount: 2, schedule_kind: 'INTERVAL', schedule_times: null, interval_hours: 8 } },
      },
      { fn: 'add_stock_movement', args: expect.objectContaining({ p_kind: 'COUNT', p_amount: 4 }) },
    ]);
    expect(hasPending(db, patient.uid)).toBe(true);
  });

  it('encerrar, retomar, comprar e excluir entram na fila', () => {
    const { med } = synced();
    meds.archive(med.id, '2026-12-10');
    meds.archive(med.id, '2026-12-10');
    meds.unarchive(med.id);
    meds.addStock(med.id, 30);
    meds.remove(med.id);
    meds.remove(med.id);
    expect(queue().map((o) => [o.fn, 'p_data' in o.args ? o.args.p_data : null])).toEqual([
      ['save_medication', { archived: true, ended_on: '2026-12-10' }],
      ['save_medication', { archived: false, ended_on: null }],
      ['add_stock_movement', null],
      ['delete_medication', null],
    ]);
  });

  it('texto ou número acima do limite é recusado e nada fica gravado', () => {
    const { patient, med } = synced();
    expect(() => meds.update(med.id, { name: 'a'.repeat(201) })).toThrow('Nome: use no máximo 200 caracteres');
    expect(() => meds.update(med.id, { instructions: 'a'.repeat(2001) })).toThrow('2000');
    expect(() => meds.update(med.id, { lowStockLeadDays: 400 })).toThrow('entre 0 e 365');
    expect(() => meds.addStock(med.id, 200_000)).toThrow('100000');
    expect(() => meds.create({ ...med, schedule: { kind: 'INTERVAL', intervalHours: 8 }, uid: undefined, name: 'b'.repeat(201) } as never)).toThrow();
    expect(meds.get(med.id)).toEqual(med);
    expect(meds.listByProfile(patient.id)).toHaveLength(1);
    expect(queue()).toEqual([]);
    meds.update(med.id, { name: '💊'.repeat(200) }); // 200 caracteres para o servidor
    expect(queue()).toHaveLength(1);
  });

  it('caractere que derrubaria o lote inteiro não vai', () => {
    const { med } = synced();
    meds.update(med.id, { instructions: 'a\0bc💊' });
    expect(queue()).toEqual([{ fn: 'save_medication', args: expect.objectContaining({ p_data: { instructions: 'abc💊' } }) }]);
  });

  it('dentro de uma transação maior, desfaz junto com ela', () => {
    const { patient } = synced();
    expect(() =>
      db.transaction((tx) => {
        const inner = createMedicationRepository(tx as unknown as AppDatabase);
        const med = inner.create({ ...newMedicationInput(patient.id) });
        createPrescriptionRepository(tx as unknown as AppDatabase).add({ medicationId: med.id, issuedOn: '2026-12-01', validityDays: 9999 });
      }),
    ).toThrow('Validade em dias');
    expect(meds.listByProfile(patient.id)).toHaveLength(1);
    expect(queue()).toEqual([]);
  });
});

const newMedicationInput = (profileId: number) => ({
  profileId,
  name: 'Metformina',
  unit: 'comprimido' as const,
  treatmentType: 'CONTINUOUS' as const,
  prescriptionType: 'SIMPLES' as const,
  startsAt: at('01T09:00'),
  schedule: { kind: 'INTERVAL' as const, intervalHours: 12 },
  doseAmount: 1,
});

describe('receita', () => {
  it('leva o caminho da foto no servidor só quando há foto', () => {
    const { patient, med } = synced();
    const plain = rx.add({ medicationId: med.id, issuedOn: '2026-12-01', validityDays: 30, prescriber: ' ' });
    const photo = rx.add({ medicationId: med.id, issuedOn: '2026-12-02', validityDays: 30, prescriber: 'Dra. Ana', photoUri: 'receitas/1.jpg' });
    const path = `${patient.uid}/${photo.uid}.jpg`;
    expect(db.select().from(prescriptions).all().map((p) => p.photoPath)).toEqual([null, path]);
    expect(queue().map((o) => o.args)).toEqual([
      { p_id: plain.uid, p_medication: med.uid, p_issued_on: '2026-12-01', p_validity_days: 30, p_prescriber: null, p_photo_path: null },
      { p_id: photo.uid, p_medication: med.uid, p_issued_on: '2026-12-02', p_validity_days: 30, p_prescriber: 'Dra. Ana', p_photo_path: path },
    ]);
    expect(() => rx.add({ medicationId: med.id, issuedOn: '2026-12-03', validityDays: 30, prescriber: 'x'.repeat(201) })).toThrow('200');
  });
});

describe('dose', () => {
  it('tomada leva o movimento do estoque; pulada não', () => {
    const { med } = synced();
    const taken = doses.record(med.id, DOSE, 'TAKEN', at('05T09:10'), { takenAt: at('05T09:05') });
    const skipped = doses.record(med.id, at('05T21:00'), 'SKIPPED', at('05T21:10'), { note: '  ' });
    expect(taken.recordedByMember).toBe('membro');
    expect(queue()).toEqual([
      {
        fn: 'record_dose',
        args: {
          p_id: taken.uid,
          p_medication: med.uid,
          p_scheduled_at: '2026-12-05T09:00:00.000Z',
          p_status: 'TAKEN',
          p_amount: 1,
          p_taken_at: '2026-12-05T09:05:00.000Z',
          p_note: null,
          p_recorded_at: '2026-12-05T09:10:00.000Z',
          p_movement_id: taken.stockUid,
          p_clock: taken.stockClock,
        },
      },
      { fn: 'record_dose', args: expect.objectContaining({ p_id: skipped.uid, p_taken_at: null, p_note: null, p_movement_id: null, p_clock: null }) },
    ]);
    expect(() => doses.record(med.id, at('06T09:00'), 'SKIPPED', at('06T09:00'), { note: 'x'.repeat(501) })).toThrow('Motivo');
    expect(db.select().from(doseLogs).all()).toHaveLength(2);
  });

  it('desfazer antes de enviar some da fila; depois de tentar enviar, vira undo_dose', () => {
    const { med } = synced();
    doses.record(med.id, DOSE, 'TAKEN', DOSE);
    doses.undo(med.id, DOSE);
    expect(queue()).toEqual([]);
    expect(stock(med.id)).toBe(10);

    const log = doses.record(med.id, DOSE, 'TAKEN', DOSE);
    markAttempted();
    doses.undo(med.id, DOSE);
    const returned = db.select().from(stockMovements).where(eq(stockMovements.clock, log.stockClock! - 1)).get()!;
    expect(returned).toMatchObject({ kind: 'DOSE', amount: 1 });
    expect(queue()[1]).toEqual({ fn: 'undo_dose', args: { p_record: log.uid, p_movement_id: returned.uid } });
    expect(stock(med.id)).toBe(10);
  });

  it('desfazer uma dose pulada também leva um identificador do pedido', () => {
    const { med } = synced();
    const log = doses.record(med.id, DOSE, 'SKIPPED', DOSE);
    clearQueue(); // já enviada
    doses.undo(med.id, DOSE);
    expect(queue()).toEqual([{ fn: 'undo_dose', args: { p_record: log.uid, p_movement_id: expect.stringMatching(UUID) } }]);
  });

  it('corrigir uma dose enviada: desfaz e registra; corrigir de novo troca só o registro que não saiu', () => {
    const { med } = synced();
    const first = doses.record(med.id, DOSE, 'TAKEN', DOSE);
    clearQueue();
    doses.record(med.id, DOSE, 'SKIPPED', DOSE);
    const last = doses.record(med.id, DOSE, 'TAKEN', DOSE);
    expect(queue()).toEqual([
      { fn: 'undo_dose', args: expect.objectContaining({ p_record: first.uid }) },
      { fn: 'record_dose', args: expect.objectContaining({ p_id: last.uid, p_status: 'TAKEN', p_movement_id: last.stockUid }) },
    ]);
    expect(stock(med.id)).toBe(9);
  });

  it('corrigir a hora mantém no servidor o momento do desconto, também depois de uma contagem', () => {
    const { med } = synced();
    const first = doses.record(med.id, DOSE, 'TAKEN', DOSE);
    expect(queue().at(-1)!.args).not.toHaveProperty('p_offline');
    clearQueue(); // já enviada
    // Outro celular pode ter contado depois, sem este saber: o desconto novo fica no lugar da devolução.
    doses.record(med.id, DOSE, 'TAKEN', DOSE);
    const returned = db.select().from(stockMovements).where(eq(stockMovements.clock, first.stockClock! - 1)).get()!;
    expect(queue()).toEqual([
      { fn: 'undo_dose', args: { p_record: first.uid, p_movement_id: returned.uid } },
      { fn: 'record_dose', args: expect.objectContaining({ p_clock: first.stockClock, p_offline: true }) },
    ]);
    // Pulada → tomada é um desconto novo: o sincronizador decide na hora de enviar.
    doses.record(med.id, DOSE, 'SKIPPED', DOSE);
    doses.record(med.id, DOSE, 'TAKEN', DOSE);
    expect(queue().at(-1)!.args).not.toHaveProperty('p_offline');
    const retaken = doses.record(med.id, DOSE, 'TAKEN', DOSE);
    meds.update(med.id, { stockQuantity: 20 });
    const last = doses.record(med.id, DOSE, 'TAKEN', DOSE);
    expect(last.stockClock).toBe(retaken.stockClock);
    expect(queue().at(-1)!.args).toMatchObject({ p_clock: retaken.stockClock, p_offline: true });
    expect(stock(med.id)).toBe(20);
  });

  it('dose sem desconto conhecido pelo servidor: corrigir ou desfazer não mexe no estoque', () => {
    const { med } = synced();
    doses.record(med.id, DOSE, 'TAKEN', DOSE);
    db.delete(stockMovements).where(eq(stockMovements.kind, 'DOSE')).run();
    db.update(doseLogs).set({ stockUid: null, stockClock: null }).run();
    meds.update(med.id, { stockQuantity: 5 });
    clearQueue();
    doses.record(med.id, DOSE, 'TAKEN', DOSE);
    expect(queue()[1].args).toMatchObject({ p_movement_id: null, p_clock: null });
    doses.undo(med.id, DOSE);
    expect(stock(med.id)).toBe(5);
  });

  it('só tira da fila o registro certo, do paciente certo', () => {
    const { patient, med } = synced();
    const log = doses.record(med.id, DOSE, 'TAKEN', DOSE);
    expect(dropUnsentDose(db, 'outro', log.uid)).toBe(false);
    expect(dropUnsentDose(db, patient.uid, med.uid)).toBe(false);
    expect(dropUnsentDose(db, patient.uid, log.uid)).toBe(true);
  });
});

describe('paciente', () => {
  it('editar envia só o que mudou; o fuso também vai e não pode deixar de ser fixo', () => {
    const { patient } = synced();
    people.update(patient.id, { name: 'Maria', relationship: 'mãe', color: 'azul' });
    people.setTimeZone(patient.id, ZONE);
    people.setTimeZone(patient.id, 'Europe/Lisbon');
    expect(queue().map((o) => 'p_data' in o.args && o.args.p_data)).toEqual([{ color: 'azul' }, { time_zone: 'Europe/Lisbon' }]);
    expect(() => people.setTimeZone(patient.id, null)).toThrow('fuso');
    expect(() => people.update(patient.id, { name: 'x'.repeat(121) })).toThrow('120');
    expect(people.get(patient.id)).toMatchObject({ name: 'Maria', timeZone: 'Europe/Lisbon' });
  });

  it('criar dependente não gera nada e enfileirar paciente só local é ignorado', () => {
    const local = people.createDependent({ name: 'Ana' });
    enqueue(db, local.uid, { fn: 'delete_patient', args: { p_patient: local.uid } });
    expect([queue(), syncStateOf(db, local.uid)]).toEqual([[], undefined]);
  });

  it.each([
    ['PRINCIPAL', 'delete_patient'],
    ['CAREGIVER', 'leave_patient'],
  ] as const)('%s que exclui: a fila dele vira só %s e sync_patients espera a confirmação', (role, fn) => {
    const { patient, med } = synced(10, role);
    const other = syncedPatient();
    people.update(other.id, { color: 'azul' });
    doses.record(med.id, DOSE, 'TAKEN', DOSE);
    people.remove(patient.id);
    expect(db.select().from(outbox).where(eq(outbox.patientUid, patient.uid)).all().map((r) => r.operation)).toEqual([{ fn, args: { p_patient: patient.uid } }]);
    expect(hasPending(db, other.uid)).toBe(true);
    expect(syncStateOf(db, patient.uid)).toBeDefined();
    expect(db.select().from(profiles).where(eq(profiles.id, patient.id)).all()).toEqual([]);
    expect(db.select().from(medications).all()).toEqual([]);
  });

  it('excluir antes ou depois de tentar criar no servidor', () => {
    const create = (patientUid: string) =>
      enqueue(db, patientUid, {
        fn: 'create_patient',
        args: { p_id: patientUid, p_display_name: 'João', p_data: { name: 'Maria', relationship: null, birth_date: null, color: null, time_zone: ZONE } },
      });
    const never = syncedPatient();
    create(never.uid);
    people.remove(never.id);
    expect([queue(), syncStateOf(db, never.uid)]).toEqual([[], undefined]);

    const tried = syncedPatient();
    create(tried.uid);
    markAttempted();
    people.remove(tried.id);
    expect(queue()).toEqual([{ fn: 'delete_patient', args: { p_patient: tried.uid } }]);
    expect(syncStateOf(db, tried.uid)).toBeDefined();
  });
});
