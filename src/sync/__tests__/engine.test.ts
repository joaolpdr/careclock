import { eq } from 'drizzle-orm';

import { createTestDatabase } from '@/db/__tests__/test-db';
import { doseConflicts, doseLogs, medications, members, outbox, prescriptions, profiles, stockMovements, syncEvents, syncPatients } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

import { createSyncEngine } from '../engine';
import { OfflineError, ServerError, SignedOutError, type Operation, type OperationResult } from '../types';
import { AT, cursorOf, FakePhotos, FakeTransport, ME, MED, op, page, PATIENT, put, queueOf, remoteDose, remoteMed, remoteMovement, remotePrescription, summary, syncedDatabase } from './fakes';

const offline = () => {
  throw new OfflineError();
};
const events = (db: AppDatabase) => db.select().from(syncEvents).all();

async function setup(options?: Parameters<typeof syncedDatabase>[0]) {
  const base = await syncedDatabase(options);
  const net = new FakeTransport();
  const photos = new FakePhotos();
  let time = Date.now();
  const engine = createSyncEngine({ db: base.db, transport: net, photos, now: () => time });
  return { ...base, net, photos, engine, advance: (ms: number) => (time += ms) };
}

/** Argumentos da única operação da chamada `i`. */
const sentArgs = (net: FakeTransport, i = 0, j = 0) => net.pushed[i][j].args as Record<string, unknown>;

describe('ciclo', () => {
  it('não recebe nada se não há novidade nem fila', async () => {
    const { net, engine } = await setup();
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients']);
  });

  it('recebe mesmo sem versão nova se sobrou linha não confirmada', async () => {
    // Um desfazer aceito sem efeito no servidor, com a rede caindo antes do recebimento.
    const { db, net, engine, medicationId } = await setup();
    db.insert(stockMovements).values({ uid: 'estorno', medicationId, kind: 'DOSE', amount: 1, clock: 1999 }).run();
    await engine.sync();
    expect(net.log).toEqual(['myPatients', 'pull 10']);
    expect(db.select().from(stockMovements).all().map((m) => m.uid)).toEqual(['contagem']);
  });

  it('envia em ordem, em lotes de 100, e só depois recebe', async () => {
    const { db, net, engine } = await setup();
    put(db, ...Array.from({ length: 250 }, (_, i) => op.rename(`n${i}`)));
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients', 'push 100', 'push 100', 'push 50', 'pull 10']);
    expect(net.pushed.flat()).toEqual(Array.from({ length: 250 }, (_, i) => op.rename(`n${i}`)));
    expect(queueOf(db)).toEqual([]);
  });

  it('baixa um paciente novo em páginas e retoma de onde parou', async () => {
    const db = await createTestDatabase();
    const net = new FakeTransport();
    const engine = createSyncEngine({ db, transport: net, photos: new FakePhotos() });
    net.patients = [summary({ role: 'CAREGIVER' })];
    net.onPull = (_, after) => {
      if (after === 0) return page({ next: 5, done: false, medications: [remoteMed()], stock_movements: [remoteMovement('contagem')] });
      if (net.log.filter((l) => l === 'pull 5').length === 1) throw new OfflineError();
      return page({ dose_records: [remoteDose('a')] });
    };
    expect(await engine.sync()).toEqual({ status: 'offline' });
    expect(cursorOf(db)).toBe(5);
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients', 'pull 0', 'pull 5', 'myPatients', 'pull 5']);
    expect(db.select().from(doseLogs).all()).toHaveLength(1);
    expect(db.select().from(syncPatients).get()).toEqual({ patientUid: PATIENT, memberUid: ME, role: 'CAREGIVER', cursor: 10, isSelf: false });
  });

  it('mudança local durante a espera descarta a página, é enviada e só então recebe', async () => {
    const { db, net, engine } = await setup();
    net.patients = [summary({ version: 11 })];
    let first = true;
    net.onPull = () => {
      if (first) put(db, op.rename('local'));
      const name = first ? 'antigo' : 'do servidor';
      first = false;
      return page({ version: 12, next: 12, medications: [remoteMed({ name })] });
    };
    const names: string[] = [];
    net.onPush = (ops) => {
      names.push(db.select().from(medications).get()!.name);
      return ops.map(() => ({ status: 'ok' }));
    };
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients', 'pull 10', 'push 1', 'pull 10']);
    expect(names).toEqual(['Losartana']); // a página antiga não chegou a ser aplicada
    expect(db.select().from(medications).get()!.name).toBe('do servidor');
  });

  it('erro em um paciente não impede os outros', async () => {
    const { db, net, engine } = await setup();
    const other = '99999999-9999-4999-8999-999999999999';
    net.patients = [summary({ version: 11 }), summary({ patient_id: other })];
    net.onPull = (id) => {
      if (id === PATIENT) throw new ServerError('not_found');
      const result = page();
      result.patient = { ...result.patient, id: other, name: 'José' };
      return result;
    };
    expect(await engine.sync()).toEqual({ status: 'partial', error: 'not_found' });
    expect(db.select().from(profiles).all().map((p) => p.name)).toEqual(['Maria', 'José']);
  });

  it('página que não combina com o banco faz o próximo ciclo receber tudo', async () => {
    const { db, net, engine } = await setup();
    net.patients = [summary({ version: 11 })];
    net.onPull = () => page({ dose_records: [remoteDose('a', { medication_id: 'desconhecido' })] });
    expect((await engine.sync()).status).toBe('partial');
    expect(cursorOf(db)).toBe(0);
  });

  it('login vencido encerra o ciclo', async () => {
    const { net, engine } = await setup();
    net.onMyPatients = () => {
      throw new SignedOutError();
    };
    expect(await engine.sync()).toEqual({ status: 'signed_out' });
  });

  it('nunca lança, nem expõe dados na mensagem', async () => {
    const { db, net, engine } = await setup();
    put(db, op.dose());
    net.onPush = () => [];
    const outcome = await engine.sync();
    expect(outcome.status).toBe('partial');
    expect(outcome.error).not.toContain('com água');
    expect(queueOf(db)).toHaveLength(1);
  });

  it('chamadas simultâneas não se sobrepõem, e um pedido feito no meio garante outro ciclo', async () => {
    const { net, engine } = await setup();
    let running = 0;
    let most = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    net.onMyPatients = async () => {
      most = Math.max(most, ++running);
      await gate;
      running--;
    };
    const a = engine.sync();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const during = [engine.sync(), engine.sync(), engine.sync()];
    release();
    await Promise.all([a, ...during]);
    expect(most).toBe(1);
    expect(net.log).toEqual(['myPatients', 'myPatients']);
    await engine.sync();
    expect(net.log).toHaveLength(3);
  });
});

describe('revisão de 15/12', () => {
  it('B1: erro inesperado vira "error" e o encadeamento não trava', async () => {
    const { db, engine } = await setup();
    const spy = jest.spyOn(db, 'select').mockImplementationOnce(() => {
      throw new Error('banco fechado');
    });
    expect(await engine.sync()).toEqual({ status: 'partial', error: 'banco fechado' });
    spy.mockRestore();
    expect(await engine.sync()).toEqual({ status: 'ok' });
  });

  it('B8: lote recusado inteiro: reenvia uma a uma e só a culpada vira aviso', async () => {
    const { db, net, engine } = await setup();
    put(db, op.rename('a'), op.rename('ruim'), op.rename('c'));
    net.onPush = (ops) => {
      if (ops.some((o) => (o.args as { p_data?: { name?: string } }).p_data?.name === 'ruim')) throw new ServerError('invalid');
      return ops.map(() => ({ status: 'ok' }));
    };
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients', 'push 3', 'push 1', 'push 1', 'push 1', 'pull 0']);
    expect(queueOf(db)).toEqual([]);
    expect(events(db)).toMatchObject([{ kind: 'rejected', payload: { error: 'invalid', operation: op.rename('ruim') } }]);
  });
});

describe('enviar', () => {
  it('queda antes ou depois do envio: a operação fica, com a tentativa contada, e vai de novo como feita sem internet', async () => {
    const { db, net, engine } = await setup();
    put(db, op.dose());
    net.onPush = () => {
      expect(queueOf(db)[0].attempts).toBe(1); // gravado antes do envio
      throw new OfflineError();
    };
    expect(await engine.sync()).toEqual({ status: 'offline' });
    net.onPush = (ops) => ops.map(() => ({ status: 'ok', record_id: 'dose' }));
    net.onPull = () => page({ dose_records: [remoteDose('dose')] });
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect([sentArgs(net, 0).p_offline, sentArgs(net, 1).p_offline]).toEqual([false, true]);
    expect({ ...sentArgs(net, 1), p_offline: undefined }).toEqual({ ...sentArgs(net, 0), p_offline: undefined });
    expect(queueOf(db)).toEqual([]);
  });

  it('p_offline: falso só na primeira tentativa de uma operação recente; o valor da fila prevalece', async () => {
    const { db, net, engine, advance } = await setup();
    put(db, op.dose({ p_id: 'x', p_offline: true }), op.dose());
    net.onPush = offline;
    await engine.sync();
    expect([sentArgs(net, 0, 0).p_offline, sentArgs(net, 0, 1).p_offline]).toEqual([true, false]);

    db.update(outbox).set({ attempts: 0 }).run();
    advance(31_000);
    await engine.sync();
    expect(sentArgs(net, 1, 1).p_offline).toBe(true);
  });

  it('corrige o relógio só quando o desvio é grande, sem oscilar entre lotes', async () => {
    const { db, net, engine } = await setup();
    const clocks: unknown[] = [];
    for (const offset of [null, 2900, 3500, 60_000.4, 61_500, 64_000, 0]) {
      net.offset = offset;
      put(db, op.purchase(5000));
      await engine.sync();
      clocks.push((sentArgs(net, net.pushed.length - 1).p_clock as number) - 5000);
    }
    expect(clocks).toEqual([0, 0, 3500, 60_000, 60_000, 64_000, 0]);

    net.offset = -10_000;
    put(db, op.dose());
    await engine.sync();
    expect(net.pushed.at(-1)![0].args).toMatchObject({ p_clock: 2000 - 10_000, p_recorded_at: '2026-12-10T22:59:50.000Z', p_taken_at: AT });
  });

  it('aparelho atrasado: não corrige o clock que veio do último movimento recebido', async () => {
    const { db, net, engine, advance } = await setup();
    net.offset = 2 * 3_600_000;
    const lastKnown = Date.now() + net.offset;
    put(db, op.purchase(lastKnown + 2), op.purchase(Date.now() - 1000));
    advance(5 * 3_600_000); // mesmo enviado só horas depois
    await engine.sync();
    expect(sentArgs(net, 0, 0).p_clock).toBe(lastKnown + 2);
    expect(sentArgs(net, 0, 1).p_clock).toBeGreaterThan(Date.now() - 2000 + net.offset);
  });

  it('dose corrigida mantém o momento do desconto que veio do servidor', async () => {
    const { db, net, engine, medicationId } = await setup();
    net.offset = -3_600_000;
    db.insert(stockMovements).values({ uid: 'antigo', medicationId, kind: 'DOSE', amount: -1, clock: 2000, version: 4 }).run();
    put(db, op.dose({ p_clock: 2000 }), op.dose({ p_id: 'outra', p_clock: 9_000_000 }));
    await engine.sync();
    expect([sentArgs(net, 0, 0).p_clock, sentArgs(net, 0, 1).p_clock]).toEqual([2000, 5_400_000]);
  });

  const table: [string, Operation, OperationResult, string | null, boolean][] = [
    ['ok', op.dose(), { status: 'ok' }, null, false],
    ['already_resolved', { fn: 'resolve_conflict', args: { p_conflict: 'c', p_resolution: 'BOTH' } }, { status: 'already_resolved' }, null, false],
    ['already_recorded', op.dose(), { status: 'already_recorded', record_id: 'outra' }, 'already_recorded', true],
    ['conflict', op.dose(), { status: 'conflict', conflict_id: 'dose' }, 'conflict', true],
    ['conflict_open', op.undo(), { status: 'conflict_open' }, null, true],
    ['deleted', op.purchase(), { status: 'deleted' }, null, true],
    ['not_found ao desfazer', op.undo(), { error: 'not_found' }, null, true],
    ['not_found ao excluir remédio', op.removeMed(), { error: 'not_found' }, null, true],
    ['not_found em outra operação', op.dose(), { error: 'not_found' }, 'rejected', true],
    ['forbidden', op.undo(), { error: 'forbidden' }, 'rejected', true],
    ['forbidden ao excluir o paciente', op.remove(), { error: 'forbidden' }, 'rejected', true],
  ];
  it.each(table)('resposta %s', async (_, operation, result, kind, receivesAll) => {
    const { db, net, engine } = await setup();
    put(db, operation);
    net.onPush = () => [result];
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients', 'push 1', receivesAll ? 'pull 0' : 'pull 10']);
    expect(queueOf(db)).toEqual([]);
    const payload = kind === 'rejected' ? { operation, error: 'error' in result ? result.error : null } : { operation, result };
    expect(events(db).map((e) => [e.patientUid, e.kind, e.payload])).toEqual(kind ? [[PATIENT, kind, payload]] : []);
  });

  it.each([
    ['delete_patient', op.remove(), { status: 'ok' }],
    ['leave_patient', op.leave(), { status: 'ok' }],
    ['delete_patient já feito', op.remove(), { error: 'not_found' }],
  ])('%s confirmado encerra a sincronização', async (_, operation, result) => {
    const { db, net, engine } = await setup();
    db.delete(profiles).run();
    put(db, operation);
    net.onPush = () => [result];
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(db.select().from(syncPatients).all()).toEqual([]);
    expect(events(db)).toEqual([]);
    expect(net.log).toEqual(['myPatients', 'push 1']);
  });

  it('a criação do paciente vai sozinha e grava o membro', async () => {
    const { db, net, engine } = await setup({ cursor: 0 });
    db.update(syncPatients).set({ memberUid: null }).run();
    net.patients = [];
    put(db, op.create(), op.rename('x'));
    net.onPush = (ops) => ops.map((o) => (o.fn === 'create_patient' ? { status: 'ok', member_id: ME } : { status: 'ok' }));
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients', 'push 1', 'push 1', 'pull 0']);
    expect(db.select().from(syncPatients).get()).toMatchObject({ memberUid: ME, cursor: 10 });
  });

  it('criação recusada: o paciente volta a ser local, com todos os dados', async () => {
    const { db, net, engine } = await setup({ cursor: 0 });
    db.update(syncPatients).set({ memberUid: null }).run();
    db.update(medications).set({ version: null }).run();
    net.patients = [];
    put(db, op.create(), op.rename('x'), op.purchase());
    net.onPush = () => [{ error: 'limit' }];
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients', 'push 1']);
    expect(queueOf(db)).toEqual([]);
    expect(db.select().from(syncPatients).all()).toEqual([]);
    expect(db.select().from(medications).all()).toHaveLength(1);
    expect(events(db)).toMatchObject([{ kind: 'rejected', payload: { operation: op.create(), error: 'limit' } }]);
  });

  it('excluir o paciente com um envio em andamento: a resposta antiga não gera aviso', async () => {
    const { db, net, engine } = await setup();
    put(db, op.dose());
    net.onPush = (ops) => {
      if (ops[0].fn === 'delete_patient') return [{ status: 'ok' }];
      db.delete(profiles).run();
      db.delete(outbox).run();
      put(db, op.remove());
      return [{ error: 'forbidden' }];
    };
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients', 'push 1', 'push 1']);
    expect(events(db)).toEqual([]);
    expect(db.select().from(syncPatients).all()).toEqual([]);
  });
});

describe('acesso', () => {
  const fill = (db: AppDatabase, medicationId: number) => {
    db.insert(members).values({ uid: ME, profileId: 1, role: 'PRINCIPAL', displayName: 'João' }).run();
    db.insert(prescriptions).values({ uid: 'receita', medicationId, issuedOn: '2026-12-01', validityDays: 30, photoPath: 'p', photoUri: 'receitas/x.jpg', version: 5 }).run();
    db.insert(stockMovements).values({ uid: 'mov', medicationId, kind: 'DOSE', amount: -1, clock: 2000, version: 7 }).run();
    const dose = { medicationId, recordedAt: new Date(AT), amount: 1, recordedByMember: ME, version: 6 };
    db.insert(doseLogs).values({ ...dose, uid: 'a', doseKey: 'k1', scheduledAt: new Date(1), status: 'TAKEN', stockUid: 'mov', stockClock: 2000 }).run();
    db.insert(doseLogs).values({ ...dose, uid: 'b', doseKey: 'k2', scheduledAt: new Date(2), status: 'SKIPPED' }).run();
    db.insert(doseConflicts).values({ uid: 'c', medicationId, doseLogUid: 'a', status: 'TAKEN', amount: 1, recordedAt: new Date(AT), recordedByMember: ME }).run();
  };

  it('perdido: apaga tudo do paciente e avisa', async () => {
    const { db, net, engine, medicationId } = await setup();
    fill(db, medicationId);
    put(db, op.dose());
    net.patients = [];
    expect(await engine.sync()).toEqual({ status: 'ok' });
    for (const t of [profiles, medications, prescriptions, doseLogs, stockMovements, members, doseConflicts, outbox, syncPatients]) expect(db.select().from(t).all()).toEqual([]);
    expect(events(db)).toMatchObject([{ patientUid: PATIENT, kind: 'access_lost', payload: { name: 'Maria' } }]);
    expect(net.log).toEqual(['myPatients']);
  });

  it.each([op.remove(), op.leave()])('encerrado pela própria pessoa ($fn), com a resposta perdida: sem aviso', async (operation) => {
    const { db, net, engine } = await setup();
    db.delete(profiles).run();
    put(db, operation);
    net.onPush = offline;
    expect(await engine.sync()).toEqual({ status: 'offline' });
    net.patients = [];
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect([db.select().from(syncPatients).all(), queueOf(db), events(db)]).toEqual([[], [], []]);
    expect(net.pushed).toHaveLength(1);
  });

  it('o titular nunca é apagado: vira local, com uid novos e ligações intactas', async () => {
    const { db, net, engine, medicationId } = await setup({ isOwner: true });
    fill(db, medicationId);
    net.patients = [];
    expect(await engine.sync()).toEqual({ status: 'ok' });

    const profile = db.select().from(profiles).get()!;
    const med = db.select().from(medications).get()!;
    const logs = db.select().from(doseLogs).orderBy(doseLogs.doseKey).all();
    const movements = db.select().from(stockMovements).orderBy(stockMovements.clock).all();
    const receipt = db.select().from(prescriptions).get()!;
    const uids = [profile, med, receipt, ...logs, ...movements].map((r) => r.uid);
    expect(new Set(uids).size).toBe(7);
    for (const uid of uids) expect(uid).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    for (const old of [PATIENT, MED]) expect(uids).not.toContain(old);
    for (const row of [med, receipt, ...logs, ...movements]) expect(row.version).toBeNull();
    expect(logs[0]).toMatchObject({ stockUid: movements[1].uid, stockClock: 2000, recordedByMember: null });
    expect(logs[1].stockUid).toBeNull();
    expect(med.stockQuantity).toBe(10);
    expect(receipt).toMatchObject({ photoPath: null, photoUri: 'receitas/x.jpg' });
    expect([db.select().from(doseConflicts).all(), db.select().from(members).all(), db.select().from(syncPatients).all()]).toEqual([[], [], []]);
    expect(events(db)).toMatchObject([{ kind: 'access_lost' }]);

    net.log = [];
    await engine.sync();
    expect(net.log).toEqual(['myPatients']); // local: nada dele vai para o servidor
  });

  it('paciente criado durante a consulta da lista não parece perdido', async () => {
    const { db, net, engine } = await setup();
    const other = '99999999-9999-4999-8999-999999999999';
    net.onMyPatients = () => {
      db.insert(profiles).values({ uid: other, name: 'José' }).run();
      db.insert(syncPatients).values({ patientUid: other, role: 'PRINCIPAL' }).run();
      const create = op.create() as Extract<Operation, { fn: 'create_patient' }>;
      db.insert(outbox).values({ patientUid: other, operation: { ...create, args: { ...create.args, p_id: other } } }).run();
      net.onMyPatients = () => {};
    };
    net.onPush = () => [{ status: 'ok', member_id: 'm' }];
    net.onPull = () => {
      const result = page();
      result.patient = { ...result.patient, id: other, name: 'José' };
      return result;
    };
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(db.select().from(profiles).all()).toHaveLength(2);
    expect(events(db)).toEqual([]);
  });

  it('paciente "eu" baixado num celular novo nasce titular', async () => {
    const db = await createTestDatabase();
    const net = new FakeTransport();
    const engine = createSyncEngine({ db, transport: net, photos: new FakePhotos() });
    net.patients = [summary({ is_self: true }), summary({ patient_id: 'outro', member_id: 'm2' })];
    net.onPull = (id) => (id === PATIENT ? page() : page({ patient: { ...page().patient, id: 'outro', name: 'Pedro' } }));
    expect(await engine.sync()).toEqual({ status: 'ok' });
    const rows = db.select({ uid: profiles.uid, isOwner: profiles.isOwner }).from(profiles).all();
    expect(rows).toEqual([
      { uid: PATIENT, isOwner: true },
      { uid: 'outro', isOwner: false },
    ]);
    expect(db.select().from(syncPatients).where(eq(syncPatients.patientUid, PATIENT)).get()?.isSelf).toBe(true);
  });

  it('"eu" já presente vira titular, mas nunca um segundo titular', async () => {
    const { db, net, engine } = await setup();
    net.patients = [summary({ is_self: true })];
    await engine.sync();
    expect(db.select().from(profiles).get()?.isOwner).toBe(true);

    const other = await setup({ isOwner: false });
    other.db.insert(profiles).values({ name: 'Ana', isOwner: true }).run();
    other.net.patients = [summary({ is_self: true })];
    await other.engine.sync();
    const owners = other.db.select().from(profiles).where(eq(profiles.isOwner, true)).all();
    expect(owners.map((p) => p.name)).toEqual(['Ana']);
  });

  it('atualiza o papel', async () => {
    const { db, net, engine } = await setup();
    net.patients = [summary({ role: 'CAREGIVER' })];
    await engine.sync();
    expect(db.select().from(syncPatients).get()).toMatchObject({ role: 'CAREGIVER', cursor: 10 });
  });
});

describe('fotos', () => {
  const addReceipt = (db: AppDatabase, medicationId: number, uid: string, over: object = {}) =>
    db.insert(prescriptions).values({ uid, medicationId, issuedOn: '2026-12-01', validityDays: 30, version: 5, ...over }).run();
  const path = (id: string) => `${PATIENT}/${id}.jpg`;

  it('envia o arquivo antes da receita; perdido ou recusado, a receita segue sem foto', async () => {
    const { db, net, engine, photos, medicationId } = await setup();
    for (const id of ['boa', 'perdida', 'recusada']) {
      addReceipt(db, medicationId, id, { photoUri: `receitas/${id}.jpg`, version: null });
      put(db, op.prescription(id));
    }
    photos.files.set('receitas/boa.jpg', new Uint8Array([1]));
    photos.files.set('receitas/recusada.jpg', new Uint8Array([2]));
    net.onUpload = (p) => {
      if (p === path('recusada')) throw new ServerError('http_413');
    };
    net.onPull = () => page({ prescriptions: ['boa', 'perdida', 'recusada'].map((id) => remotePrescription(id, { photo_path: id === 'boa' ? path(id) : null })) });
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients', `upload ${path('boa')}`, `upload ${path('recusada')}`, 'push 3', 'pull 10']);
    expect(net.pushed[0].map((o) => (o.args as { p_photo_path: string | null }).p_photo_path)).toEqual([path('boa'), null, null]);
    // A pessoa fica sabendo das duas que não foram.
    expect(events(db).map((e) => [e.kind, e.payload])).toEqual([
      ['photo_not_sent', { prescription: 'perdida', medication: MED }],
      ['photo_not_sent', { prescription: 'recusada', medication: MED }],
    ]);
  });

  it('na primeira carga, a foto só sobe depois de o paciente existir', async () => {
    const { db, net, engine, photos, medicationId } = await setup({ cursor: 0 });
    addReceipt(db, medicationId, 'receita', { photoUri: 'x' });
    photos.files.set('x', new Uint8Array([1]));
    put(db, op.create(), op.prescription());
    net.onPush = (ops) => ops.map(() => ({ status: 'ok', member_id: ME }));
    await engine.sync();
    expect(net.log).toEqual(['myPatients', 'push 1', `upload ${path('receita')}`, 'push 1', 'pull 0']);
  });

  it('queda no envio da foto não gasta a tentativa', async () => {
    const { db, net, engine, photos, medicationId } = await setup();
    addReceipt(db, medicationId, 'receita', { photoUri: 'x' });
    photos.files.set('x', new Uint8Array([1]));
    put(db, op.prescription());
    net.onUpload = offline;
    expect(await engine.sync()).toEqual({ status: 'offline' });
    expect(queueOf(db)[0].attempts).toBe(0);
  });

  it('baixa as que faltam por último; uma falha não falha o ciclo e é tentada de novo', async () => {
    const { db, net, engine, photos, medicationId } = await setup();
    addReceipt(db, medicationId, 'r1', { photoPath: path('r1') });
    addReceipt(db, medicationId, 'r2', { photoPath: path('r2') });
    addReceipt(db, medicationId, 'r3', { photoPath: path('r3'), photoUri: 'já tenho' });
    net.onDownload = (p) => {
      if (p === path('r1')) throw new ServerError('not_found');
      return new Uint8Array([7]);
    };
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(photos.files.get('receitas/r2.jpg')).toEqual(new Uint8Array([7]));
    net.log = [];
    net.onDownload = offline;
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(net.log).toEqual(['myPatients', `download ${path('r1')}`]);
  });

  it('receita excluída durante o download não deixa arquivo', async () => {
    const { db, net, engine, photos, medicationId } = await setup();
    addReceipt(db, medicationId, 'r1', { photoPath: path('r1') });
    net.onDownload = () => {
      db.delete(prescriptions).where(eq(prescriptions.uid, 'r1')).run();
      return new Uint8Array([7]);
    };
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect(photos.files.size).toBe(0);
  });

  it('perder o acesso apaga os arquivos das receitas', async () => {
    const { db, net, engine, photos, medicationId } = await setup();
    addReceipt(db, medicationId, 'r1', { photoPath: path('r1'), photoUri: 'receitas/r1.jpg' });
    photos.files.set('receitas/r1.jpg', new Uint8Array([7]));
    photos.files.set('receitas/de-outro.jpg', new Uint8Array([8]));
    net.patients = [];
    expect(await engine.sync()).toEqual({ status: 'ok' });
    expect([...photos.files.keys()]).toEqual(['receitas/de-outro.jpg']);
  });
});

it('criação recusada por identificador já usado: o paciente fica, com identificadores novos', async () => {
  const { db, net, engine } = await setup();
  db.update(syncPatients).set({ memberUid: null }).run();
  put(db, op.create());
  net.patients = [];
  net.onPush = () => [{ error: 'not_found' }];
  await engine.sync();
  const [profile] = db.select().from(profiles).all();
  expect(profile).toMatchObject({ name: 'Maria' });
  expect(profile.uid).not.toBe(PATIENT);
  expect(db.select().from(medications).all()).toMatchObject([{ version: null }]);
  expect(db.select().from(syncPatients).all()).toEqual([]);
  expect(events(db)).toMatchObject([{ kind: 'rejected' }]);
});
