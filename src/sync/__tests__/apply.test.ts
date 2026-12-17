import { createTestDatabase } from '@/db/__tests__/test-db';
import { doseConflicts, doseLogs, doseSnoozes, medications, members, prescriptions, profiles, stockMovements, syncPatients } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

import { applyPage, hasUnconfirmedRows } from '../apply';
import type { ChangesPage, RemoteConflict } from '../types';
import { AT, cursorOf, ME, MED, op, page, PATIENT, put, remoteDose, remoteMed, remoteMovement, remotePrescription, syncedDatabase } from './fakes';

const doses = (db: AppDatabase) => db.select().from(doseLogs).orderBy(doseLogs.uid).all();
const med = (db: AppDatabase) => db.select().from(medications).get()!;
const tombstone = (kind: ChangesPage['tombstones'][number]['kind'], id: string) => ({ kind, id, patient_id: PATIENT, version: 9 });

const conflict = (over: Partial<RemoteConflict> = {}): RemoteConflict => ({
  id: 'segundo',
  patient_id: PATIENT,
  medication_id: MED,
  version: 8,
  dose_record_id: 'a',
  status: 'TAKEN',
  amount: 1,
  taken_at: AT,
  note: null,
  recorded_at: AT,
  recorded_by: ME,
  resolution: null,
  replaced: null,
  resolved_by: null,
  resolved_at: null,
  ...over,
});

const localDose = (db: AppDatabase, medicationId: number, over: Partial<typeof doseLogs.$inferInsert> = {}) =>
  db
    .insert(doseLogs)
    .values({ uid: 'local', medicationId, doseKey: '2026-12-10T20:00', scheduledAt: new Date(AT), recordedAt: new Date(AT), status: 'TAKEN', amount: 1, ...over })
    .run();

describe('applyPage', () => {
  it('cria o paciente inteiro a partir da primeira página', async () => {
    const db = await createTestDatabase();
    db.insert(syncPatients).values({ patientUid: PATIENT, memberUid: ME, role: 'CAREGIVER' }).run();
    const full = page({
      members: [{ id: ME, patient_id: PATIENT, version: 1, role: 'PRINCIPAL', display_name: 'João', joined_at: AT, removed_at: null }],
      medications: [remoteMed()],
      prescriptions: [remotePrescription('receita', { photo_path: `${PATIENT}/receita.jpg` })],
      dose_records: [remoteDose('a')],
      dose_conflicts: [conflict()],
      stock_movements: [remoteMovement('contagem'), remoteMovement('mov', { kind: 'DOSE', amount: -1, clock: 2000 })],
    });

    // Aplicar de novo a mesma página dá o mesmo resultado.
    for (const after of [0, 10]) {
      expect(applyPage(db, PATIENT, after, full)).toBe('done');
      expect(db.select().from(profiles).all()).toMatchObject([{ uid: PATIENT, name: 'Maria', isOwner: false, createdAt: new Date('2026-12-01T10:00:00.500Z') }]);
      expect(db.select().from(members).all()).toMatchObject([{ uid: ME, displayName: 'João', removedAt: null }]);
      expect(db.select().from(medications).all()).toMatchObject([
        { uid: MED, timeZone: 'America/Sao_Paulo', scheduleTimes: ['08:00', '20:00'], stockQuantity: 9, stockKnown: true, version: 2, createdAt: new Date('2026-12-01T10:00:00.123Z') },
      ]);
      expect(db.select().from(prescriptions).all()).toMatchObject([{ uid: 'receita', photoPath: `${PATIENT}/receita.jpg`, photoUri: null, version: 6 }]);
      expect(doses(db)).toMatchObject([{ uid: 'a', recordedByMember: ME, stockUid: 'mov', stockClock: 2000, version: 5 }]);
      expect(db.select().from(doseConflicts).all()).toMatchObject([{ uid: 'segundo', doseLogUid: 'a' }]);
      expect(cursorOf(db)).toBe(10);
    }
  });

  it('dose refeita por outra pessoa deixa de ser "por você"', async () => {
    const { db, medicationId } = await syncedDatabase();
    localDose(db, medicationId, { uid: 'minha', recordedByProfileId: 1, recordedByMember: ME });
    localDose(db, medicationId, { uid: 'sem-membro', doseKey: '2026-12-11T08:00', scheduledAt: new Date('2026-12-11T11:00:00Z'), recordedByProfileId: 1 });
    localDose(db, medicationId, { uid: 'refeita', doseKey: '2026-12-11T20:00', scheduledAt: new Date('2026-12-11T23:00:00Z'), recordedByProfileId: 1, recordedByMember: ME });
    applyPage(db, PATIENT, 10, page({
      dose_records: [
        remoteDose('minha'),
        remoteDose('sem-membro', { dose_key: '2026-12-11T08:00', scheduled_at: '2026-12-11T11:00:00Z' }),
        remoteDose('refeita', { dose_key: '2026-12-11T20:00', scheduled_at: '2026-12-11T23:00:00Z', recorded_by: 'outro-membro' }),
      ],
    }));
    expect(doses(db).map((d) => [d.uid, d.recordedByMember, d.recordedByProfileId])).toEqual([
      ['minha', ME, 1],
      ['refeita', 'outro-membro', null],
      ['sem-membro', ME, 1],
    ]);
  });

  it('deixa o estoque desconhecido até chegar um movimento', async () => {
    const db = await createTestDatabase();
    db.insert(syncPatients).values({ patientUid: PATIENT, memberUid: ME, role: 'CAREGIVER' }).run();
    applyPage(db, PATIENT, 0, page({ medications: [remoteMed()] }));
    expect(med(db)).toMatchObject({ stockKnown: false, stockQuantity: 0 });
  });

  it('mantém o que só existe neste aparelho', async () => {
    const { db, medicationId } = await syncedDatabase({ isOwner: true });
    db.insert(prescriptions).values({ uid: 'receita', medicationId, issuedOn: '2026-12-01', validityDays: 30, photoUri: 'receitas/x.jpg' }).run();
    applyPage(db, PATIENT, 10, page({ medications: [remoteMed({ name: 'Outro', version: 11 })], prescriptions: [remotePrescription('receita')] }));
    expect(db.select().from(profiles).get()!.isOwner).toBe(true);
    expect(db.select().from(prescriptions).get()).toMatchObject({ photoUri: 'receitas/x.jpg', validityDays: 180, version: 6 });
    expect(med(db)).toMatchObject({ name: 'Outro', version: 11, stockQuantity: 10, stockKnown: true });
  });

  it('muda o fuso do paciente também nos remédios que não vieram na página', async () => {
    const { db } = await syncedDatabase();
    const changed = page({ version: 11, next: 11 });
    changed.patient.time_zone = 'Europe/Lisbon';
    applyPage(db, PATIENT, 10, changed);
    expect(med(db).timeZone).toBe('Europe/Lisbon');
    expect(db.select().from(profiles).get()!.timeZone).toBe('Europe/Lisbon');
  });

  it.each([
    ['mesmo dose_key', { scheduledAt: new Date('2026-12-10T22:00:00Z') }],
    ['mesmo scheduled_at', { doseKey: '2026-12-10T23:00Z' }],
  ])('a dose do servidor substitui a local com %s e outro uid', async (_, over) => {
    const { db, medicationId } = await syncedDatabase();
    localDose(db, medicationId, { ...over, version: 4 });
    db.insert(doseSnoozes).values({ medicationId, doseKey: '2026-12-10T20:00', scheduledAt: new Date(AT), until: new Date(AT) }).run();
    db.insert(doseSnoozes).values({ medicationId, doseKey: 'outra', scheduledAt: new Date(0), until: new Date(0) }).run();
    applyPage(db, PATIENT, 10, page({ dose_records: [remoteDose('a')] }));
    expect(doses(db).map((d) => d.uid)).toEqual(['a']);
    expect(db.select().from(doseSnoozes).all().map((s) => s.doseKey)).toEqual(['outra']);
  });

  it('aguenta chaves trocadas entre registros da mesma página', async () => {
    const { db, medicationId } = await syncedDatabase();
    localDose(db, medicationId, { uid: 'a', doseKey: 'k1', scheduledAt: new Date(1000), recordedByProfileId: 7 });
    localDose(db, medicationId, { uid: 'b', doseKey: 'k2', scheduledAt: new Date(2000) });
    const at = (ms: number) => new Date(ms).toISOString();
    applyPage(db, PATIENT, 10, page({ dose_records: [remoteDose('a', { dose_key: 'k2', scheduled_at: at(1000) }), remoteDose('b', { dose_key: 'k1', scheduled_at: at(2000) })] }));
    expect(doses(db).map((d) => [d.uid, d.doseKey])).toEqual([['a', 'k2'], ['b', 'k1']]);
  });

  it('não confunde doses de remédios diferentes no mesmo horário', async () => {
    const { db, medicationId } = await syncedDatabase();
    localDose(db, medicationId, { version: 4 });
    applyPage(db, PATIENT, 10, page({ medications: [remoteMed({ id: 'm2', version: 11 })], dose_records: [remoteDose('a', { medication_id: 'm2' })] }));
    expect(doses(db).map((d) => d.uid)).toEqual(['a', 'local']);
  });

  it('acha o movimento da dose mesmo quando ele vem na página seguinte', async () => {
    const { db } = await syncedDatabase({ cursor: 0 });
    expect(applyPage(db, PATIENT, 0, page({ next: 5, done: false, dose_records: [remoteDose('a')] }))).toBe('more');
    expect(doses(db)[0].stockUid).toBeNull();
    applyPage(db, PATIENT, 5, page({ stock_movements: [remoteMovement('mov', { kind: 'DOSE', amount: -1, clock: 2000 })] }));
    expect(doses(db)[0].stockUid).toBe('mov');
    expect(med(db).stockQuantity).toBe(9);
  });

  it('tombstones apagam pelo uid, com repetição e com uid desconhecido', async () => {
    const { db, medicationId } = await syncedDatabase();
    localDose(db, medicationId, { version: 4 });
    db.insert(prescriptions).values({ uid: 'receita', medicationId, issuedOn: '2026-12-01', validityDays: 30, version: 4 }).run();
    applyPage(db, PATIENT, 10, page({ dose_conflicts: [conflict({ dose_record_id: 'local' })] }));
    const dead = page({ tombstones: [tombstone('dose_record', 'local'), tombstone('dose_conflict', 'segundo'), tombstone('prescription', 'receita'), tombstone('medication', 'nunca-vi')] });
    for (let i = 0; i < 2; i++) expect(applyPage(db, PATIENT, 10, dead)).toBe('done');
    expect(doses(db)).toEqual([]);
    expect(db.select().from(doseConflicts).all()).toEqual([]);
    expect(db.select().from(prescriptions).all()).toEqual([]);
    expect(db.select().from(medications).all()).toHaveLength(1);

    applyPage(db, PATIENT, 10, page({ tombstones: [tombstone('medication', MED)] }));
    expect(db.select().from(stockMovements).all()).toEqual([]);
  });

  it('ao terminar, apaga o que o servidor nunca confirmou e refaz o estoque', async () => {
    const { db, profileId, medicationId } = await syncedDatabase({ cursor: 0 });
    localDose(db, medicationId);
    db.insert(stockMovements).values({ uid: 'mov', medicationId, kind: 'DOSE', amount: -1, clock: 2000 }).run();
    db.insert(prescriptions).values({ uid: 'receita', medicationId, issuedOn: '2026-12-01', validityDays: 30 }).run();
    db.insert(medications).values({ ...med(db), id: undefined, uid: 'recusado', profileId, version: null }).run();
    // Outro paciente, só deste aparelho: a varredura não toca nele.
    const other = db.insert(profiles).values({ name: 'José' }).returning().get();
    db.insert(medications).values({ ...med(db), id: undefined, uid: 'so-local', profileId: other.id, version: null }).run();
    expect(hasUnconfirmedRows(db, PATIENT)).toBe(true);

    applyPage(db, PATIENT, 0, page({ next: 5, done: false }));
    expect(doses(db)).toHaveLength(1); // só no fim se sabe que sobrou
    applyPage(db, PATIENT, 5, page());

    expect(doses(db)).toEqual([]);
    expect(db.select().from(prescriptions).all()).toEqual([]);
    expect(db.select().from(stockMovements).all().map((m) => m.uid)).toEqual(['contagem']);
    expect(db.select().from(medications).all().map((m) => [m.uid, m.stockQuantity])).toEqual([[MED, 10], ['so-local', 10]]);
    expect(hasUnconfirmedRows(db, PATIENT)).toBe(false);
  });

  it('descarta a página se a fila não está vazia ou o ponto de partida mudou', async () => {
    const { db } = await syncedDatabase();
    const news = page({ medications: [remoteMed({ name: 'Novo' })], version: 12, next: 12 });
    expect(applyPage(db, PATIENT, 4, news)).toBe('stale');
    put(db, op.rename('Maria José'));
    expect(applyPage(db, PATIENT, 10, news)).toBe('stale');
    expect(med(db).name).toBe('Losartana');
    expect(cursorOf(db)).toBe(10);
    db.delete(syncPatients).run();
    expect(applyPage(db, PATIENT, 10, news)).toBe('gone');
  });

  it('desfaz a página inteira se algo nela não combina', async () => {
    const { db } = await syncedDatabase();
    const broken = page({ medications: [remoteMed({ name: 'Novo' })], dose_records: [remoteDose('a', { medication_id: 'desconhecido' })] });
    expect(() => applyPage(db, PATIENT, 10, broken)).toThrow('desconhecido');
    expect(med(db).name).toBe('Losartana');
  });

  it('recebe 30 mil linhas em tempo razoável', async () => {
    const db = await createTestDatabase();
    db.insert(syncPatients).values({ patientUid: PATIENT, memberUid: ME, role: 'CAREGIVER' }).run();
    const start = Date.now();
    const total = 15_000;
    for (let from = 0; from < total; from += 250) {
      const ids = Array.from({ length: 250 }, (_, i) => from + i);
      applyPage(
        db,
        PATIENT,
        from,
        page({
          next: from + 250,
          done: from + 250 >= total,
          medications: from ? [] : Array.from({ length: 10 }, (_, i) => remoteMed({ id: `m${i}` })),
          dose_records: ids.map((i) => remoteDose(`d${i}`, { medication_id: `m${i % 10}`, dose_key: `k${i}`, scheduled_at: new Date(i * 1000).toISOString(), stock_clock: i })),
          stock_movements: ids.map((i) => remoteMovement(`v${i}`, { medication_id: `m${i % 10}`, kind: 'DOSE', amount: -1, clock: i })),
        }),
      );
    }
    expect(doses(db)).toHaveLength(total);
    expect(doses(db).every((d) => d.stockUid === d.uid.replace('d', 'v'))).toBe(true);
    // Folgado de propósito: pega só uma volta ao custo quadrático.
    expect(Date.now() - start).toBeLessThan(20_000);
  }, 30_000);
});
