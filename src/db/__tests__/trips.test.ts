import { createMedicationRepository } from '../repositories/medications';
import { createProfileRepository } from '../repositories/profiles';
import { createTripRepository, type TripInput } from '../repositories/trips';
import type { AppDatabase } from '../types';
import { createTestDatabase } from './test-db';

let db: AppDatabase;
let trips: ReturnType<typeof createTripRepository>;
let profiles: ReturnType<typeof createProfileRepository>;
let owner: number;
let maria: number;

const input = (over: Partial<TripInput> = {}): TripInput => ({
  destination: 'Florianópolis',
  departureOn: '2026-12-20',
  returnOn: '2026-12-29',
  profileIds: [owner, maria],
  ...over,
});

const addMedication = (profileId: number) =>
  createMedicationRepository(db).create({
    profileId,
    name: 'Levotiroxina',
    strength: '50 mcg',
    unit: 'comprimido',
    treatmentType: 'CONTINUOUS',
    prescriptionType: 'SIMPLES',
    startsAt: new Date(2026, 11, 1, 6),
    schedule: { kind: 'FIXED_TIMES', times: ['06:00'] },
    doseAmount: 1,
    stockQuantity: 30,
    unitsPerPackage: 30,
  }).id;

beforeEach(async () => {
  db = await createTestDatabase();
  trips = createTripRepository(db);
  profiles = createProfileRepository(db);
  owner = profiles.createOwner({ name: 'João' }).id;
  maria = profiles.createDependent({ name: 'Maria' }).id;
});

describe('trips', () => {
  it('cria com margem padrão de 2 dias e sem repetir pessoas', () => {
    const trip = trips.create(input({ profileIds: [owner, maria, owner] }));
    expect(trips.get(trip.id)).toMatchObject({ destination: 'Florianópolis', marginDays: 2 });
    expect(trips.profileIds(trip.id).sort()).toEqual([owner, maria].sort());
  });

  it('valida datas, margem e quem vai', () => {
    expect(() => trips.create(input({ returnOn: '2026-12-19' }))).toThrow('volta');
    expect(() => trips.create(input({ marginDays: -1 }))).toThrow('margem');
    expect(() => trips.create(input({ profileIds: [] }))).toThrow('quem vai');
    expect(() => trips.create(input({ returnOn: '2026-12-20', marginDays: 0 }))).not.toThrow();
  });

  it('edita datas e pessoas sem desfazer a mala', () => {
    const trip = trips.create(input());
    const medId = addMedication(owner);
    trips.setPacked(trip.id, medId, true);
    trips.update(trip.id, input({ destination: null, returnOn: '2027-01-02', profileIds: [owner] }));
    expect(trips.get(trip.id)).toMatchObject({ destination: null, returnOn: '2027-01-02' });
    expect(trips.profileIds(trip.id)).toEqual([owner]);
    expect(trips.packedIds(trip.id)).toEqual([medId]);
    expect(() => trips.update(999, input())).toThrow('não encontrada');
  });

  it('marcar e desmarcar a mala é idempotente', () => {
    const trip = trips.create(input());
    const medId = addMedication(owner);
    trips.setPacked(trip.id, medId, true);
    trips.setPacked(trip.id, medId, true);
    expect(trips.packedIds(trip.id)).toEqual([medId]);
    trips.setPacked(trip.id, medId, false);
    trips.setPacked(trip.id, medId, false);
    expect(trips.packedIds(trip.id)).toEqual([]);
  });

  it('excluir o dependente o tira da viagem e da mala, sem apagar a viagem', () => {
    const trip = trips.create(input());
    trips.setPacked(trip.id, addMedication(maria), true);
    profiles.remove(maria);
    expect(trips.get(trip.id)).toBeDefined();
    expect(trips.profileIds(trip.id)).toEqual([owner]);
    expect(trips.packedIds(trip.id)).toEqual([]);
  });

  it('excluir a viagem apaga pessoas e mala dela', () => {
    const trip = trips.create(input());
    trips.setPacked(trip.id, addMedication(owner), true);
    trips.remove(trip.id);
    expect(trips.get(trip.id)).toBeUndefined();
    expect(trips.profileIds(trip.id)).toEqual([]);
    expect(trips.packedIds(trip.id)).toEqual([]);
  });
});
