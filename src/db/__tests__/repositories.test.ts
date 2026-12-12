import { createDoseLogRepository } from '../repositories/dose-logs';
import { createMedicationRepository, type MedicationInput } from '../repositories/medications';
import { createPrescriptionRepository } from '../repositories/prescriptions';
import { createProfileRepository } from '../repositories/profiles';
import { createSettingsRepository, SettingKeys } from '../repositories/settings';
import { toMedicationPlan } from '../mappers';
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
    expect(medsRepo.adjustStock(med.id, 30).stockQuantity).toBe(60);
    expect(medsRepo.adjustStock(med.id, -100).stockQuantity).toBe(0);
    expect(medsRepo.setStock(med.id, 12).stockQuantity).toBe(12);
    expect(() => medsRepo.setStock(med.id, -1)).toThrow();
    expect(() => medsRepo.adjustStock(999, 1)).toThrow('não encontrado');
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

  it('guarda horário real, motivo, adiamento e autor; limpa o que não vale para o novo status', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create(levotiroxina(owner.id));
    const dose = at(2026, 12, 5, 6);

    const snoozed = logsRepo.record(med.id, dose, 'SNOOZED', at(2026, 12, 5, 6), { snoozedUntil: at(2026, 12, 5, 7) });
    expect(snoozed.snoozedUntil).toEqual(at(2026, 12, 5, 7));
    expect(snoozed.takenAt).toBeNull();

    const taken = logsRepo.record(med.id, dose, 'TAKEN', at(2026, 12, 5, 9), {
      takenAt: at(2026, 12, 5, 7),
      recordedByProfileId: owner.id,
    });
    expect(taken.takenAt).toEqual(at(2026, 12, 5, 7));
    expect(taken.snoozedUntil).toBeNull();
    expect(taken.recordedByProfileId).toBe(owner.id);

    const skipped = logsRepo.record(med.id, dose, 'SKIPPED', at(2026, 12, 5, 10), { note: 'Passei mal' });
    expect(skipped.note).toBe('Passei mal');
    expect(skipped.takenAt).toBeNull();
  });

  it('adiar exige até quando', () => {
    const owner = profilesRepo.createOwner({ name: 'João' });
    const med = medsRepo.create(levotiroxina(owner.id));
    expect(() => logsRepo.record(med.id, at(2026, 12, 5, 6), 'SNOOZED', at(2026, 12, 5, 6))).toThrow();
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

  it('medicamento inexistente não grava nada', () => {
    expect(() => logsRepo.record(999, at(2026, 12, 5), 'TAKEN', at(2026, 12, 5))).toThrow();
    expect(logsRepo.between(at(2026, 1, 1), at(2027, 1, 1))).toHaveLength(0);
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
