import { eq } from 'drizzle-orm';

import { createDoseLogRepository } from '../repositories/dose-logs';
import { createMedicationRepository, type MedicationInput } from '../repositories/medications';
import { createPrescriptionRepository } from '../repositories/prescriptions';
import { createProfileRepository } from '../repositories/profiles';
import { createSettingsRepository, SettingKeys } from '../repositories/settings';
import { toMedicationPlan } from '../mappers';
import { doseLogs, doseSnoozes, outbox, stockMovements } from '../schema';
import type { AppDatabase } from '../types';
import { createTestDatabase } from './test-db';

const at = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h);

let db: AppDatabase;
let profilesRepo: ReturnType<typeof createProfileRepository>;
let medsRepo: ReturnType<typeof createMedicationRepository>;
let rxRepo: ReturnType<typeof createPrescriptionRepository>;
let logsRepo: ReturnType<typeof createDoseLogRepository>;

beforeEach(async () => {
  db = await createTestDatabase();
  profilesRepo = createProfileRepository(db);
  medsRepo = createMedicationRepository(db);
  rxRepo = createPrescriptionRepository(db);
  logsRepo = createDoseLogRepository(db);
});

const levotiroxina = (profileId: number): MedicationInput => ({
  profileId,
  name: 'Levotiroxina',
  strength: '50 mcg',
  unit: 'comprimido',
  treatmentType: 'CONTINUOUS',
  prescriptionType: 'SIMPLES',
  startsAt: at(2026, 12, 1, 6),
  schedule: { kind: 'FIXED_TIMES', times: ['06:00'] },
  doseAmount: 1,
  stockQuantity: 30,
  unitsPerPackage: 30,
});

describe('profiles', () => {
  it('titular aparece primeiro e é único', () => {
    profilesRepo.createDependent({ name: 'Ana', relationship: 'filha' });
    const owner = profilesRepo.createOwner({ name: 'João' });
    expect(profilesRepo.list().map((p) => p.name)).toEqual(['João', 'Ana']);
    expect(owner.isOwner).toBe(true);
    expect(() => profilesRepo.createOwner({ name: 'Outro' })).toThrow('titular');
  });

  it('não permite nome vazio nem remover o titular', () => {
    expect(() => profilesRepo.createDependent({ name: '  ' })).toThrow('nome');
    const owner = profilesRepo.createOwner({ name: 'João' });
    expect(() => profilesRepo.remove(owner.id)).toThrow('titular');
    expect(() => profilesRepo.update(999, { name: 'X' })).toThrow('não encontrado');
  });

  it('remover dependente remove seus medicamentos', () => {
    const dep = profilesRepo.createDependent({ name: 'Ana' });
    const med = medsRepo.create(levotiroxina(dep.id));
    profilesRepo.remove(dep.id);
    expect(medsRepo.get(med.id)).toBeUndefined();
  });
});

describe('medications', () => {
  it('persiste e reconstrói o plano de domínio', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create({
      ...levotiroxina(owner.id),
      schedule: { kind: 'FIXED_TIMES', times: ['20:00', '08:00'] },
    });
    const plan = toMedicationPlan(medsRepo.get(med.id)!);
    expect(plan.schedule).toEqual({ kind: 'FIXED_TIMES', times: ['08:00', '20:00'] });
    expect(plan.startsAt).toEqual(at(2026, 12, 1, 6));
    expect(plan.durationDays).toBeUndefined();
  });

  it('valida regras de domínio ao criar e atualizar', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const base = levotiroxina(owner.id);
    expect(() => medsRepo.create({ ...base, treatmentType: 'TEMPORARY' })).toThrow('duração');
    expect(() => medsRepo.create({ ...base, doseAmount: 0 })).toThrow('dose');
    expect(() => medsRepo.create({ ...base, name: '' })).toThrow('nome');
    expect(() => medsRepo.create({ ...base, stockQuantity: -1 })).toThrow('negativo');
    expect(() => medsRepo.create({ ...base, unitsPerPackage: 0 })).toThrow('embalagem');

    const med = medsRepo.create(base);
    expect(() => medsRepo.update(med.id, { schedule: { kind: 'INTERVAL', intervalHours: 0 } })).toThrow();
    const updated = medsRepo.update(med.id, { schedule: { kind: 'INTERVAL', intervalHours: 12 } });
    expect(updated.scheduleTimes).toBeNull();
    expect(updated.intervalHours).toBe(12);
  });

  it('encerrados saem da lista padrão, guardam a data e podem ser retomados', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create(levotiroxina(owner.id));
    medsRepo.archive(med.id, '2026-12-07');
    expect(medsRepo.listByProfile(owner.id)).toHaveLength(0);
    expect(medsRepo.listByProfile(owner.id, { includeArchived: true })).toHaveLength(1);
    expect(medsRepo.listActive()).toHaveLength(0);
    expect(medsRepo.listArchived(owner.id)).toEqual([
      expect.objectContaining({ id: med.id, endedOn: '2026-12-07' }),
    ]);

    medsRepo.unarchive(med.id);
    expect(medsRepo.listArchived(owner.id)).toHaveLength(0);
    expect(medsRepo.get(med.id)?.endedOn).toBeNull();
  });

  it('ajuste de estoque nunca fica negativo', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create(levotiroxina(owner.id));
    expect(medsRepo.addStock(med.id, 30).stockQuantity).toBe(60);
    expect(medsRepo.update(med.id, { stockQuantity: 0.5 }).stockQuantity).toBe(0.5);
    logsRepo.record(med.id, at(2026, 12, 5, 6), 'TAKEN', at(2026, 12, 5, 6));
    expect(medsRepo.get(med.id)!.stockQuantity).toBe(0);
    expect(medsRepo.update(med.id, { stockQuantity: 12 }).stockQuantity).toBe(12);
    expect(() => medsRepo.update(med.id, { stockQuantity: -1 })).toThrow('negativo');
  });
});

describe('prescriptions', () => {
  it('receita vigente é a emitida mais recentemente', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create(levotiroxina(owner.id));
    rxRepo.add({ medicationId: med.id, issuedOn: '2026-06-01', validityDays: 180 });
    rxRepo.add({ medicationId: med.id, issuedOn: '2026-11-20', validityDays: 180 });
    expect(rxRepo.current(med.id)?.issuedOn).toBe('2026-11-20');
    expect(rxRepo.history(med.id)).toHaveLength(2);
    expect(() => rxRepo.add({ medicationId: med.id, issuedOn: '20/11/2026', validityDays: 1 })).toThrow();
    expect(() => rxRepo.add({ medicationId: med.id, issuedOn: '2026-11-20', validityDays: 0 })).toThrow();
  });
});

describe('dose logs', () => {
  it('tomar desconta estoque; corrigir para pulado devolve; repetir não desconta duas vezes', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create({ ...levotiroxina(owner.id), doseAmount: 0.5, stockQuantity: 10 });
    const dose = at(2026, 12, 5, 6);

    logsRepo.record(med.id, dose, 'TAKEN', at(2026, 12, 5, 6));
    expect(medsRepo.get(med.id)!.stockQuantity).toBe(9.5);

    logsRepo.record(med.id, dose, 'TAKEN', at(2026, 12, 5, 7));
    expect(medsRepo.get(med.id)!.stockQuantity).toBe(9.5);

    logsRepo.record(med.id, dose, 'SKIPPED', at(2026, 12, 5, 8));
    expect(medsRepo.get(med.id)!.stockQuantity).toBe(10);

    const logs = logsRepo.between(at(2026, 12, 5), at(2026, 12, 6), med.id);
    expect(logs).toHaveLength(1);
    expect(logs[0].status).toBe('SKIPPED');
  });

  it('guarda horário real, motivo e autor; limpa o que não vale para o novo status', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create(levotiroxina(owner.id));
    const dose = at(2026, 12, 5, 6);

    const taken = logsRepo.record(med.id, dose, 'TAKEN', at(2026, 12, 5, 9), {
      takenAt: at(2026, 12, 5, 7),
      recordedByProfileId: owner.id,
    });
    expect(taken.takenAt).toEqual(at(2026, 12, 5, 7));
    expect(taken.recordedByProfileId).toBe(owner.id);

    const skipped = logsRepo.record(med.id, dose, 'SKIPPED', at(2026, 12, 5, 10), { note: 'Passei mal' });
    expect(skipped.note).toBe('Passei mal');
    expect(skipped.takenAt).toBeNull();
  });

  it('adiar não ocupa o registro, não apaga uma dose tomada e some quando a dose é resolvida', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create(levotiroxina(owner.id));
    const dose = at(2026, 12, 5, 6);
    const snoozes = () => db.select().from(doseSnoozes).all();

    expect(logsRepo.snooze(med.id, dose, at(2026, 12, 5, 7))).toBe(true);
    expect(logsRepo.snooze(med.id, dose, at(2026, 12, 5, 8))).toBe(true);
    expect(snoozes()).toEqual([expect.objectContaining({ medicationId: med.id, until: at(2026, 12, 5, 8) })]);
    expect(logsRepo.between(at(2026, 12, 5), at(2026, 12, 6))).toHaveLength(0);

    logsRepo.record(med.id, dose, 'TAKEN', at(2026, 12, 5, 8));
    expect(snoozes()).toHaveLength(0);
    expect(logsRepo.snooze(med.id, dose, at(2026, 12, 5, 9))).toBe(false);
    expect(logsRepo.between(at(2026, 12, 5), at(2026, 12, 6))[0].status).toBe('TAKEN');
  });

  it('desfazer uma dose tomada devolve o estoque e apaga o registro', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create({ ...levotiroxina(owner.id), stockQuantity: 10 });
    const dose = at(2026, 12, 5, 6);
    logsRepo.record(med.id, dose, 'TAKEN', at(2026, 12, 5, 6));
    expect(medsRepo.get(med.id)!.stockQuantity).toBe(9);

    logsRepo.undo(med.id, dose);
    expect(medsRepo.get(med.id)!.stockQuantity).toBe(10);
    expect(logsRepo.between(at(2026, 12, 5), at(2026, 12, 6), med.id)).toHaveLength(0);

    logsRepo.undo(med.id, dose); // sem registro: nada muda
    logsRepo.record(med.id, dose, 'SKIPPED', at(2026, 12, 5, 6));
    logsRepo.undo(med.id, dose);
    expect(medsRepo.get(med.id)!.stockQuantity).toBe(10);
  });

  describe('corrigir é desfazer e registrar de novo', () => {
    const dose = at(2026, 12, 5, 6);
    const setup = (stockQuantity: number, doseAmount = 1) =>
      medsRepo.create({ ...levotiroxina(profilesRepo.createOwner({ name: 'João' }).id), stockQuantity, doseAmount });
    const stock = (id: number) => medsRepo.get(id)!.stockQuantity;

    it('TAKEN → SKIPPED → TAKEN: cada correção tem identificador novo e o estoque fecha', () => {
      const med = setup(10);
      const logs = (['TAKEN', 'SKIPPED', 'TAKEN'] as const).map((status) => {
        const log = logsRepo.record(med.id, dose, status, dose);
        return { log, stock: stock(med.id) };
      });
      expect(logs.map((l) => l.stock)).toEqual([9, 10, 9]);
      expect(new Set(logs.map((l) => l.log.uid)).size).toBe(3);
      expect(logs.map((l) => l.log.stockUid != null && l.log.stockClock != null)).toEqual([true, false, true]);
      logsRepo.undo(med.id, dose);
      expect(stock(med.id)).toBe(10);
    });

    it('a quantidade de uma dose já tomada é mantida, mesmo se a dose do remédio mudou', () => {
      const med = setup(10, 2);
      logsRepo.record(med.id, dose, 'TAKEN', dose);
      medsRepo.update(med.id, { doseAmount: 3 });
      expect(logsRepo.record(med.id, dose, 'TAKEN', dose, { takenAt: at(2026, 12, 5, 7) }).amount).toBe(2);
      expect(stock(med.id)).toBe(8);
      expect(logsRepo.record(med.id, dose, 'SKIPPED', dose).amount).toBe(2);
      expect(stock(med.id)).toBe(10);
    });

    it('desfazer com o estoque zerado não cria comprimido', () => {
      const med = setup(0);
      logsRepo.record(med.id, dose, 'TAKEN', dose);
      expect(stock(med.id)).toBe(0);
      logsRepo.undo(med.id, dose);
      expect(stock(med.id)).toBe(0);
    });

    it('uma contagem feita depois da dose vale: corrigir a hora ou desfazer não mexe nela', () => {
      const med = setup(10);
      logsRepo.record(med.id, dose, 'TAKEN', dose);
      medsRepo.update(med.id, { stockQuantity: 20 });
      logsRepo.record(med.id, dose, 'TAKEN', dose, { takenAt: at(2026, 12, 5, 7) });
      expect(stock(med.id)).toBe(20);
      logsRepo.undo(med.id, dose);
      expect(stock(med.id)).toBe(20);
    });

    it('com o relógio do aparelho atrasado, o estorno não empata com a contagem anterior', () => {
      for (let i = 0; i < 20; i++) {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000_000_000 - i);
        const med = medsRepo.create(levotiroxina((profilesRepo.getOwner() ?? profilesRepo.createOwner({ name: 'João' })).id));
        logsRepo.record(med.id, dose, 'TAKEN', dose);
        logsRepo.undo(med.id, dose);
        expect(stock(med.id)).toBe(30);
        now.mockRestore();
      }
    });

    it('registro antigo, sem o momento do desconto: corrigir a hora não muda o estoque e desfazer devolve', () => {
      const med = setup(10);
      const log = logsRepo.record(med.id, dose, 'TAKEN', dose);
      db.delete(stockMovements).where(eq(stockMovements.uid, log.stockUid!)).run();
      db.update(doseLogs).set({ stockUid: null, stockClock: null }).run();
      medsRepo.update(med.id, { stockQuantity: 5 });
      logsRepo.record(med.id, dose, 'TAKEN', dose, { takenAt: at(2026, 12, 5, 7) });
      expect(stock(med.id)).toBe(5);
      db.update(doseLogs).set({ stockUid: null, stockClock: null }).run();
      logsRepo.undo(med.id, dose);
      expect(stock(med.id)).toBe(6);
    });
  });

  it('última dose registrada: o mais tarde entre o previsto e a tomada', () => {
    const med = medsRepo.create(levotiroxina(profilesRepo.createOwner({ name: 'João' }).id));
    expect(logsRepo.lastRecordedAt(med.id)).toBeNull();
    logsRepo.record(med.id, at(2026, 12, 4, 6), 'SKIPPED', at(2026, 12, 4, 6));
    logsRepo.record(med.id, at(2026, 12, 5, 6), 'TAKEN', at(2026, 12, 5, 6), { takenAt: at(2026, 12, 5, 8) });
    expect(logsRepo.lastRecordedAt(med.id)).toEqual(at(2026, 12, 5, 8));
  });

  it('medicamento inexistente não grava nada', () => {
    expect(() => logsRepo.record(999, at(2026, 12, 5), 'TAKEN', at(2026, 12, 5))).toThrow();
    expect(logsRepo.between(at(2026, 1, 1), at(2027, 1, 1))).toHaveLength(0);
  });
});

describe('preparo para o compartilhamento', () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  it('toda linha nova ganha um identificador universal próprio', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const a = medsRepo.create(levotiroxina(owner.id));
    const b = medsRepo.create(levotiroxina(owner.id));
    const rx = rxRepo.add({ medicationId: a.id, issuedOn: '2026-06-01', validityDays: 180 });
    const log = logsRepo.record(a.id, at(2026, 12, 5, 6), 'TAKEN', at(2026, 12, 5, 6));
    const uids = [owner.uid, a.uid, b.uid, rx.uid, log.uid, ...db.select().from(stockMovements).all().map((m) => m.uid)];
    for (const uid of uids) expect(uid).toMatch(UUID);
    expect(new Set(uids).size).toBe(uids.length);
  });

  it('paciente só deste aparelho nunca gera operação para enviar', () => {
    const dep = profilesRepo.createDependent({ name: 'Ana' });
    const med = medsRepo.create(levotiroxina(dep.id));
    rxRepo.add({ medicationId: med.id, issuedOn: '2026-06-01', validityDays: 180, photoUri: 'receitas/1.jpg' });
    logsRepo.record(med.id, at(2026, 12, 5, 6), 'TAKEN', at(2026, 12, 5, 6));
    logsRepo.record(med.id, at(2026, 12, 5, 6), 'SKIPPED', at(2026, 12, 5, 7), { note: 'x'.repeat(600) });
    logsRepo.undo(med.id, at(2026, 12, 5, 6));
    medsRepo.addStock(med.id, 30);
    medsRepo.update(med.id, { name: 'y'.repeat(300), stockQuantity: 5 });
    medsRepo.archive(med.id, '2026-12-07');
    profilesRepo.setTimeZone(dep.id, null);
    profilesRepo.update(dep.id, { name: 'z'.repeat(200) });
    medsRepo.remove(med.id);
    medsRepo.remove(med.id); // repetir não falha
    profilesRepo.remove(dep.id);
    expect(db.select().from(outbox).all()).toHaveLength(0);
    expect(db.select().from(stockMovements).all()).toHaveLength(0);
  });

  it('editar o remédio sem mexer no estoque não cria uma contagem nova', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create(levotiroxina(owner.id));
    medsRepo.update(med.id, { doseAmount: 2, stockQuantity: 30, stockKnown: true });
    expect(db.select().from(stockMovements).all()).toHaveLength(1);
  });

  it('estoque nunca informado continua desconhecido depois de uma dose', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create({ ...levotiroxina(owner.id), stockQuantity: 0, stockKnown: false });
    logsRepo.record(med.id, at(2026, 12, 5, 6), 'TAKEN', at(2026, 12, 5, 6));
    expect(medsRepo.get(med.id)).toMatchObject({ stockKnown: false, stockQuantity: 0 });
  });

  it('a mesma dose no fuso do paciente é um registro só, e o fuso vale para os remédios dele', () => {
    const owner = profilesRepo.createOwner({ name: 'Maria' });
    const before = medsRepo.create(levotiroxina(owner.id));
    profilesRepo.setTimeZone(owner.id, 'America/Sao_Paulo');
    const after = medsRepo.create(levotiroxina(owner.id));
    expect([medsRepo.get(before.id)!.timeZone, after.timeZone]).toEqual(['America/Sao_Paulo', 'America/Sao_Paulo']);

    const dose = new Date('2026-12-05T09:00:00Z'); // 06:00 em São Paulo
    const log = logsRepo.record(after.id, dose, 'TAKEN', dose);
    expect(log.doseKey).toBe('2026-12-05T06:00');
    logsRepo.record(after.id, dose, 'TAKEN', dose);
    expect(medsRepo.get(after.id)!.stockQuantity).toBe(29);
    expect(() => profilesRepo.setTimeZone(owner.id, 'Marte/Base')).toThrow();
  });

  it('trocar horários fixos por intervalo não faz a dose já tomada voltar a ficar pendente', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create(levotiroxina(owner.id));
    const dose = at(2026, 12, 5, 6);
    logsRepo.record(med.id, dose, 'TAKEN', dose);
    medsRepo.update(med.id, { schedule: { kind: 'INTERVAL', intervalHours: 12 } });
    expect(logsRepo.snooze(med.id, dose, at(2026, 12, 5, 7))).toBe(false);
    logsRepo.record(med.id, dose, 'TAKEN', dose);
    expect(medsRepo.get(med.id)!.stockQuantity).toBe(29);
  });
});

describe('settings', () => {
  it('grava, sobrescreve e remove preferências', () => {
    const settings = createSettingsRepository(db);
    const key = SettingKeys.healthDataConsentAt;
    expect(settings.get(key)).toBeUndefined();
    settings.set(key, '2026-12-07T09:41:00.000Z');
    settings.set(key, '2026-12-08T10:00:00.000Z');
    expect(settings.get(key)).toBe('2026-12-08T10:00:00.000Z');
    settings.remove(key);
    expect(settings.get(key)).toBeUndefined();
  });
});
