import { eq } from 'drizzle-orm';

import { doseLogs, medications, members, prescriptions, stockMovements } from '@/db/schema';

import { expectConverged, expectNothingLost, settle } from './checks';
import { sleep } from './clock';
import { Phone, ZONE } from './phone';
import { join, readServer, sql } from './server';
import { phoneState, serverState } from './state';
import { cleanUp, createAccounts, doseAt, sharedPatient, type Accounts } from './world';

let accounts: Accounts;
beforeAll(async () => {
  accounts = await createAccounts();
});
afterEach(() => cleanUp(accounts));

const status = async (phone: Phone) => (await phone.sync()).status;
const kinds = (phone: Phone) => phone.events().map((e) => e.kind);
const serverStock = (patient: string, med: string) => serverState(patient)!.medications[med].stock.quantity;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

describe('primeira carga', () => {
  /** Paciente com meses de uso antes de existir conta. A metade mais antiga não tem o movimento da dose guardado. */
  async function withHistory() {
    const phone = await Phone.create('ana1', accounts.ana);
    const patient = phone.addPatient();
    const med = phone.addMed(patient, { stockQuantity: 200, activeIngredient: 'losartana', strength: '50 mg', unitsPerPackage: 30, instructions: 'Com água' });
    const unknown = phone.addMed(patient, { name: 'Dipirona', stockQuantity: 0, stockKnown: false, schedule: { kind: 'INTERVAL', intervalHours: 6 } });
    for (let d = 130; d > 0; d--) {
      if (d % 10 === 0) phone.skip(med, doseAt(d), 'Passou mal');
      else phone.take(med, doseAt(d));
      if (d === 65) {
        phone.buy(med, 30);
        const old = phone.db.update(doseLogs).set({ stockUid: null, stockClock: null });
        old.where(eq(doseLogs.medicationId, phone.med(med).id)).run();
      }
    }
    phone.take(unknown, doseAt(2, 10));
    phone.addRx(med, '2026-06-01');
    phone.addRx(med, '2026-11-20');
    return { phone, patient, med, unknown };
  }

  it('sobe tudo apesar de quedas em cada etapa, sem mudar o estoque nem o histórico', async () => {
    const { phone, patient, med, unknown } = await withHistory();
    const before = { stock: phone.stock(med), logs: phone.logs(med).map((l) => [l.uid, l.status, l.amount, l.doseKey]).sort() };
    expect(before.stock).toBe(200 + 30 - 117);

    phone.share(patient);
    const queued = phone.queue().length;
    expect(queued).toBeGreaterThan(130);
    phone.share(patient);
    expect(phone.queue()).toHaveLength(queued);
    expect(phone.patient(patient).timeZone).toBe(ZONE);

    phone.net.plan('myPatients', 'before');
    expect(await status(phone)).toBe('offline');
    phone.net.plan('push', 'before');
    expect(await status(phone)).toBe('offline');
    phone.net.plan('push', 'after');
    expect(await status(phone)).toBe('offline');
    phone.net.plan('push', 'after', 1);
    expect(await status(phone)).toBe('offline');
    phone.net.plan('pull', 'after');
    expect(await status(phone)).toBe('offline');
    expect(phone.net.unused).toBe(0);

    await settle([phone]);
    expectConverged([phone], patient);
    expectNothingLost([phone]);
    expect(phone.stock(med)).toBe(before.stock);
    expect(phone.logs(med).map((l) => [l.uid, l.status, l.amount, l.doseKey]).sort()).toEqual(before.logs);
    expect(phone.med(unknown)).toMatchObject({ stockKnown: false, stockQuantity: 0 });
    expect(phone.events()).toEqual([]);
  });

  it('o segundo celular da mesma conta recebe tudo, também com páginas perdidas', async () => {
    const { phone, patient, med } = await withHistory();
    phone.share(patient);
    await settle([phone]);
    const second = await Phone.create('ana2', accounts.ana);
    second.net.plan('pull', 'after');
    expect(await status(second)).toBe('offline');
    await settle([phone, second]);
    expectConverged([phone, second], patient);
    expect(second.stock(med)).toBe(phone.stock(med));
    expect(second.patient(patient).isOwner).toBe(false);
    expect(second.syncRows()).toEqual([expect.objectContaining({ patientUid: patient, role: 'PRINCIPAL' })]);
  });

  it('create_patient recusado devolve o paciente ao aparelho com tudo, e ele pode ser compartilhado de novo', async () => {
    const phone = await Phone.create('ana1', accounts.ana);
    const patient = phone.addPatient();
    // O mesmo id já é de um paciente de outra pessoa: o servidor recusa.
    await accounts.bia.rpc('create_patient', { p_id: patient, p_display_name: 'Bia', p_data: { name: 'Outro', time_zone: ZONE } });
    phone.take(phone.addMed(patient), doseAt(1));
    phone.share(patient);
    await phone.sync();
    expect(kinds(phone)).toEqual(['rejected']);
    expect(phone.queue()).toEqual([]);
    expect(phone.syncRows()).toEqual([]);
    const kept = phone.profiles.list();
    expect(kept).toEqual([expect.objectContaining({ name: 'Maria' })]);
    expect(kept[0].uid).not.toBe(patient); // o id antigo já está gasto
    const [med] = phone.meds.listByProfile(kept[0].id);
    expect(phone.logs(med.uid)).toHaveLength(1);
    expect(med.stockQuantity).toBe(29);
    expect(readServer(patient)).toMatchObject({ patient: { name: 'Outro' }, medications: [] });

    phone.share(kept[0].uid);
    await settle([phone]);
    expectConverged([phone], kept[0].uid);
    expect(phone.stock(med.uid)).toBe(29);
  });
});

describe('quem recebe o quê', () => {
  it('a convidada recebe só o paciente dela, e o que é só local nunca sai do aparelho', async () => {
    const ana1 = await Phone.create('ana1', accounts.ana);
    const bia1 = await Phone.create('bia1', accounts.bia);
    const maria = ana1.addPatient('Maria');
    const jose = ana1.addPatient('José');
    const secret = ana1.addPatient('Paciente só local');
    const biaOwn = bia1.addPatient('Filho da Bia');
    ana1.addMed(maria);
    ana1.addMed(jose);
    const secretMed = ana1.addMed(secret, { name: 'Remédio secreto' });
    ana1.share(maria);
    ana1.share(jose);
    await settle([ana1]);
    await join(accounts.ana, maria, accounts.bia);

    // Tudo o que dá para fazer com um paciente local.
    ana1.take(secretMed, doseAt(1));
    ana1.skip(secretMed, doseAt(2));
    ana1.take(secretMed, doseAt(2));
    ana1.undo(secretMed, doseAt(1));
    ana1.buy(secretMed, 10);
    ana1.count(secretMed, 7);
    ana1.editMed(secretMed, { doseAmount: 2 });
    ana1.addRx(secretMed, '2026-11-01', JPEG);
    ana1.editPatient(secret, { relationship: 'tia' });
    await settle([ana1, bia1]);

    expect(bia1.hasPatient(maria)).toBe(true);
    expect(bia1.hasPatient(jose)).toBe(false);
    expect(bia1.hasPatient(secret)).toBe(false);
    expect(bia1.hasPatient(biaOwn)).toBe(true);
    expect(bia1.syncRows()).toEqual([expect.objectContaining({ patientUid: maria, role: 'CAREGIVER' })]);
    expectConverged([ana1, bia1], maria);
    expectConverged([ana1], jose);

    const sent = JSON.stringify([...ana1.net.sent, ...bia1.net.sent]);
    for (const trace of [secret, secretMed, biaOwn, 'Remédio secreto', 'Paciente só local']) expect(sent).not.toContain(trace);
    expect(sql(`select id from public.patients where id in ('${secret}', '${biaOwn}')`)).toEqual([]);
    expect(ana1.logs(secretMed)).toHaveLength(1);
  });

  it('remoção: a convidada perde os dados no ciclo seguinte, com aviso, e volta com novo convite', async () => {
    const { ana1, bia1, phones, patient, med, biaMember } = await sharedPatient(accounts);
    bia1.take(med, doseAt(1));
    await accounts.ana.rpc('remove_member', { p_patient: patient, p_member: biaMember });
    expect(await status(bia1)).toBe('ok');
    expect(bia1.hasPatient(patient)).toBe(false);
    expect(bia1.db.select().from(medications).all()).toEqual([]);
    expect(bia1.db.select().from(doseLogs).all()).toEqual([]);
    expect(bia1.db.select().from(members).all()).toEqual([]);
    expect(bia1.queue()).toEqual([]);
    expect(bia1.syncRows()).toEqual([]);
    expect(kinds(bia1)).toEqual(['access_lost']);
    expect(bia1.events()[0].payload).toMatchObject({ name: 'Maria', unsent: 1 });

    await settle([ana1]);
    expect(await join(accounts.ana, patient, accounts.bia)).toBe(biaMember);
    await settle(phones);
    expectConverged(phones, patient);
  });

  it.each(['before', 'after', 'twice'] as const)('saída da convidada (%s): some dali sem aviso, não volta, e o histórico continua', async (fault) => {
    const { ana1, ana2, bia1, patient, med, biaMember } = await sharedPatient(accounts);
    bia1.take(med, doseAt(1));
    await settle([bia1]);
    bia1.removePatient(patient);
    expect(bia1.hasPatient(patient)).toBe(false);
    bia1.net.plan('push', fault);
    await bia1.sync();
    expect(bia1.net.unused).toBe(0);
    expect(bia1.hasPatient(patient)).toBe(false);
    await settle([bia1, ana1, ana2]);
    expect(bia1.hasPatient(patient)).toBe(false);
    expect(bia1.syncRows()).toEqual([]);
    expect(bia1.events()).toEqual([]);
    expectConverged([ana1, ana2], patient);
    const state = serverState(patient)!;
    expect(state.members[biaMember].removedAt).not.toBeNull();
    expect(Object.values(state.doses)).toEqual([expect.objectContaining({ recordedBy: biaMember })]);
  });

  it.each(['before', 'after', 'twice'] as const)('excluir o paciente (%s) apaga para todos', async (fault) => {
    const { ana1, ana2, bia1, patient, med } = await sharedPatient(accounts);
    ana1.take(med, doseAt(1)); // ainda na fila: não pode atrapalhar a exclusão
    ana1.removePatient(patient);
    ana1.net.plan('push', fault);
    await ana1.sync();
    expect(ana1.net.unused).toBe(0);
    expect(ana1.hasPatient(patient)).toBe(false);
    await settle([ana1, ana2, bia1]);
    expect(readServer(patient)).toBeNull();
    for (const phone of [ana1, ana2, bia1]) {
      expect(phone.hasPatient(patient)).toBe(false);
      expect(phone.syncRows()).toEqual([]);
      expect(phone.db.select().from(stockMovements).all()).toEqual([]);
    }
    expect(ana1.events()).toEqual([]);
    expect(kinds(bia1)).toEqual(['access_lost']);
  });

  it('excluir antes da primeira tentativa de envio não manda nada', async () => {
    const phone = await Phone.create('ana1', accounts.ana);
    const patient = phone.addPatient();
    phone.addMed(patient);
    phone.share(patient);
    phone.removePatient(patient);
    expect(phone.queue()).toEqual([]);
    expect(phone.syncRows()).toEqual([]);
    expect(await status(phone)).toBe('ok');
    expect(phone.net.sent).toEqual([]);
    expect(readServer(patient)).toBeNull();
  });

  it('excluir depois que o create_patient saiu e a resposta se perdeu apaga no servidor', async () => {
    const phone = await Phone.create('ana1', accounts.ana);
    const patient = phone.addPatient();
    phone.addMed(patient);
    phone.share(patient);
    phone.net.plan('push', 'after');
    expect(await status(phone)).toBe('offline');
    expect(readServer(patient)).not.toBeNull();
    phone.removePatient(patient);
    await settle([phone]);
    expect(readServer(patient)).toBeNull();
    expect(phone.syncRows()).toEqual([]);
    expect(phone.hasPatient(patient)).toBe(false);
  });

  it('o perfil do titular nunca é apagado: vira local, com identificadores novos', async () => {
    const ana1 = await Phone.create('ana1', accounts.ana);
    const ana2 = await Phone.create('ana2', accounts.ana);
    const owner = ana1.run(() => ana1.profiles.createOwner({ name: 'Ana' }));
    const med = ana1.addMed(owner.uid);
    ana1.take(med, doseAt(1));
    ana1.addRx(med);
    ana1.share(owner.uid);
    await settle([ana1, ana2]);
    expectConverged([ana1, ana2], owner.uid);
    expect(ana1.patient(owner.uid).isOwner).toBe(true);
    // O titular é o paciente "eu" da conta: no outro celular ele também nasce titular (docs/CONTA.md, item 2).
    expect(ana2.patient(owner.uid).isOwner).toBe(true);

    const uids = () => [medications, prescriptions, doseLogs, stockMovements].flatMap((t) => ana1.db.select().from(t).all());
    const before = uids().map((r) => r.uid);
    // O app não deixa excluir o titular; o paciente some do servidor por fora (ex.: apagar a conta, etapa 7).
    await accounts.ana.rpc('delete_patient', { p_patient: owner.uid });
    await settle([ana2, ana1]);
    expect(ana2.profiles.getOwner()?.uid).not.toBe(owner.uid);
    const kept = ana1.profiles.getOwner()!;
    expect(kept.name).toBe('Ana');
    expect(kept.uid).not.toBe(owner.uid);
    expect(uids()).toHaveLength(before.length);
    for (const row of uids()) {
      expect(before).not.toContain(row.uid);
      expect(row.version).toBeNull();
    }
    expect(ana1.db.select().from(medications).all()[0].stockQuantity).toBe(29);
    expect(ana1.syncRows()).toEqual([]);

    // E pode ser compartilhado outra vez, porque nenhum id se repete.
    ana1.share(kept.uid);
    await settle([ana1, ana2]);
    expectConverged([ana1, ana2], kept.uid);
    expect(ana1.events().filter((e) => e.kind === 'rejected')).toEqual([]);
  });

  it('passar o papel de principal: a nova principal edita e a antiga deixa de poder', async () => {
    const { ana1, bia1, phones, patient, med, biaMember } = await sharedPatient(accounts);
    await accounts.ana.rpc('transfer_principal', { p_patient: patient, p_member: biaMember });
    await settle(phones);
    expect(bia1.syncRows()[0].role).toBe('PRINCIPAL');
    expect(ana1.syncRows()[0].role).toBe('CAREGIVER');
    bia1.editMed(med, { instructions: 'Em jejum' });
    await settle(phones);
    expect(ana1.med(med).instructions).toBe('Em jejum');
    expectConverged(phones, patient);
    await accounts.bia.rpc('delete_patient', { p_patient: patient });
  });
});

describe('a mesma dose por duas pessoas', () => {
  it('com internet: a segunda é avisada e nada é descontado em dobro', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    const first = ana1.take(med, doseAt(1));
    expect(await status(ana1)).toBe('ok');
    const second = bia1.take(med, doseAt(1));
    expect(await status(bia1)).toBe('ok');
    expect(kinds(bia1)).toEqual(['already_recorded']);
    expect(JSON.stringify(bia1.events()[0].payload)).toContain(second);
    expect(JSON.stringify(bia1.events()[0].payload)).toContain('Ana');
    await settle(phones);
    expectConverged(phones, patient);
    expectNothingLost(phones);
    expect(bia1.logs(med).map((l) => l.uid)).toEqual([first]);
    expect(bia1.stock(med)).toBe(29);
  });

  it('com os dois ciclos ao mesmo tempo, exatamente uma vence', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    for (const day of [1, 2, 3]) {
      ana1.take(med, doseAt(day));
      bia1.take(med, doseAt(day));
      await Promise.all([ana1.sync(), bia1.sync()]);
    }
    await settle(phones);
    expectConverged(phones, patient);
    expectNothingLost(phones);
    expect(phones.flatMap((p) => p.events())).toHaveLength(3);
    expect(ana1.stock(med)).toBe(27);
  });

  async function openConflict() {
    const world = await sharedPatient(accounts);
    const { ana1, bia1, phones, med, patient } = world;
    const first = ana1.take(med, doseAt(1), new Date(doseAt(1).getTime() + 5 * 60_000));
    const second = bia1.take(med, doseAt(1), new Date(doseAt(1).getTime() + 20 * 60_000));
    bia1.waitOffline();
    await settle([ana1]);
    await settle(phones);
    expect(kinds(bia1)).toEqual(['conflict']);
    for (const phone of phones) {
      expect(phone.conflicts()).toEqual([expect.objectContaining({ uid: second, doseLogUid: first, resolution: null })]);
      expect(phone.stock(med)).toBe(29);
    }
    expectConverged(phones, patient);
    return { ...world, first, second };
  }

  it.each([
    ['KEEP_FIRST', 29, 5],
    ['USE_SECOND', 29, 20],
    ['BOTH', 28, 5],
  ] as const)('sem internet vira conflito; %s vale em todos os celulares', async (resolution, stock, minutes) => {
    const { bia1, phones, patient, med, first, second } = await openConflict();
    bia1.resolve(second, resolution);
    bia1.net.plan('push', 'after');
    expect(await status(bia1)).toBe('offline');
    await settle(phones);
    expectConverged(phones, patient);
    expectNothingLost(phones);
    for (const phone of phones) {
      expect(phone.conflicts()[0]).toMatchObject({ uid: second, resolution });
      const [log] = phone.logs(med);
      expect(log.uid).toBe(first);
      expect(log.takenAt).toEqual(new Date(doseAt(1).getTime() + minutes * 60_000));
      expect(phone.stock(med)).toBe(stock);
    }
  });

  it('decisões opostas em dois celulares: vale a primeira e todos ficam iguais', async () => {
    const { ana1, bia1, phones, patient, med, second } = await openConflict();
    ana1.resolve(second, 'BOTH');
    bia1.resolve(second, 'KEEP_FIRST');
    await settle([ana1]);
    await settle(phones);
    expectConverged(phones, patient);
    expect(bia1.conflicts()[0].resolution).toBe('BOTH');
    expect(bia1.stock(med)).toBe(28);
  });

  it('desfazer uma dose dada duas vezes deixa a outra no lugar', async () => {
    const { ana1, bia1, phones, patient, med, second } = await openConflict();
    bia1.resolve(second, 'BOTH');
    await settle(phones);
    ana1.undo(med, doseAt(1));
    await settle(phones);
    expectConverged(phones, patient);
    expectNothingLost(phones);
    expect(ana1.logs(med)).toHaveLength(1);
    expect(ana1.stock(med)).toBe(29);
  });

  it('desfazer com conflito em aberto é recusado: a dose volta', async () => {
    const { ana1, phones, patient, med, first } = await openConflict();
    ana1.undo(med, doseAt(1));
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.logs(med).map((l) => l.uid)).toEqual([first]);
    expect(ana1.stock(med)).toBe(29);
  });
});

describe('desfazer e corrigir', () => {
  it('antes do envio: nada sai do aparelho', async () => {
    const { bia1, phones, patient, med } = await sharedPatient(accounts);
    const sent = bia1.net.sent.length;
    bia1.take(med, doseAt(1));
    bia1.undo(med, doseAt(1));
    expect(bia1.queue()).toEqual([]);
    expect(bia1.stock(med)).toBe(30);
    await settle(phones);
    expect(bia1.net.sent).toHaveLength(sent);
    expectConverged(phones, patient);
  });

  it.each(['onSend', 'onReply'] as const)('durante o envio (%s): o servidor também desfaz', async (moment) => {
    const { bia1, phones, patient, med } = await sharedPatient(accounts);
    const uid = bia1.take(med, doseAt(1));
    const undo = () => bia1.undo(med, doseAt(1));
    bia1.net.plan('push', moment === 'onSend' ? { onSend: undo } : { onReply: undo });
    expect(await status(bia1)).toBe('ok');
    expect(bia1.net.unused).toBe(0);
    await settle(phones);
    expectConverged(phones, patient);
    for (const phone of phones) {
      expect(phone.logs(med)).toEqual([]);
      expect(phone.stock(med)).toBe(30);
    }
    expect(readServer(patient)!.tombstones).toEqual([expect.objectContaining({ id: uid, kind: 'dose_record' })]);
  });

  it.each(['before', 'after'] as const)('depois de um envio que falhou (%s)', async (fault) => {
    const { bia1, phones, patient, med } = await sharedPatient(accounts);
    bia1.take(med, doseAt(1));
    bia1.net.plan('push', fault);
    expect(await status(bia1)).toBe('offline');
    bia1.undo(med, doseAt(1));
    await settle(phones);
    expectConverged(phones, patient);
    expect(bia1.logs(med)).toEqual([]);
    expect(bia1.stock(med)).toBe(30);
    expect(bia1.events()).toEqual([]);
  });

  it('depois de sincronizado, pela principal em outro celular, com a resposta perdida', async () => {
    const { ana2, bia1, phones, patient, med } = await sharedPatient(accounts);
    bia1.take(med, doseAt(1));
    await settle(phones);
    ana2.undo(med, doseAt(1));
    ana2.net.plan('push', 'after');
    expect(await status(ana2)).toBe('offline');
    await settle(phones);
    expectConverged(phones, patient);
    expect(bia1.logs(med)).toEqual([]);
    expect(bia1.stock(med)).toBe(30);
  });

  it('desfazer o registro perdido no conflito, antes de saber dele, retira só o seu', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    const first = ana1.take(med, doseAt(1));
    await settle([ana1]);
    bia1.take(med, doseAt(1));
    bia1.waitOffline();
    bia1.net.plan('push', 'after'); // o conflito existe no servidor, mas a Bia ainda não sabe
    expect(await status(bia1)).toBe('offline');
    bia1.undo(med, doseAt(1));
    await settle(phones);
    expectConverged(phones, patient);
    expectNothingLost(phones);
    expect(serverState(patient)!.conflicts).toEqual({});
    expect(bia1.logs(med).map((l) => l.uid)).toEqual([first]);
    expect(bia1.stock(med)).toBe(29);
  });

  it('corrigir de tomada para pulada, antes e depois do envio, ajusta o estoque uma vez só', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    const a = bia1.take(med, doseAt(1));
    const b = bia1.skip(med, doseAt(1), 'Vomitou');
    expect(b).not.toBe(a);
    expect(bia1.stock(med)).toBe(30);
    bia1.take(med, doseAt(2));
    await settle(phones);
    bia1.skip(med, doseAt(2), 'Engano');
    bia1.net.plan('push', 'after');
    expect(await status(bia1)).toBe('offline');
    await settle(phones);
    expectConverged(phones, patient);
    expectNothingLost(phones);
    expect(ana1.logs(med).map((l) => l.status)).toEqual(['SKIPPED', 'SKIPPED']);
    expect(ana1.stock(med)).toBe(30);
    expect(bia1.events()).toEqual([]);
  });

  it('corrigir o horário mantém a quantidade da época, mesmo que a dose do remédio tenha mudado', async () => {
    const { ana1, phones, patient, med } = await sharedPatient(accounts);
    ana1.take(med, doseAt(1));
    await settle(phones);
    ana1.editMed(med, { doseAmount: 3 });
    const later = new Date(doseAt(1).getTime() + 45 * 60_000);
    ana1.take(med, doseAt(1), later);
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.logs(med)).toEqual([expect.objectContaining({ amount: 1, takenAt: later })]);
    expect(ana1.stock(med)).toBe(29);
  });

  it('a convidada não desfaz a dose da principal: a dose volta, com aviso', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    const uid = ana1.take(med, doseAt(1));
    await settle(phones);
    bia1.undo(med, doseAt(1));
    await settle(phones);
    expectConverged(phones, patient);
    expect(bia1.logs(med).map((l) => l.uid)).toEqual([uid]);
    expect(kinds(bia1)).toEqual(['rejected']);
  });

  it('desfazer e corrigir um registro antigo, que nunca descontou o estoque', async () => {
    const phone = await Phone.create('ana1', accounts.ana);
    const patient = phone.addPatient();
    const med = phone.addMed(patient);
    phone.take(med, doseAt(3));
    phone.take(med, doseAt(2));
    phone.db.update(doseLogs).set({ stockUid: null, stockClock: null }).run();
    phone.share(patient);
    await settle([phone]);
    phone.undo(med, doseAt(3));
    phone.skip(med, doseAt(2));
    await settle([phone]);
    expectConverged([phone], patient);
    expectNothingLost([phone]);
    expect(phone.logs(med).map((l) => l.status)).toEqual(['SKIPPED']);
  });
});

describe('estoque e edição', () => {
  it('compras nos dois celulares sem internet se somam', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    ana1.buy(med, 30);
    bia1.buy(med, 60);
    bia1.net.plan('push', 'twice');
    await settle([ana1]);
    await bia1.sync();
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.stock(med)).toBe(120);
  });

  it('contagem e dose sem internet: a dose de antes já está na contagem, a de depois desconta', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    bia1.take(med, doseAt(2));
    await sleep(30);
    ana1.count(med, 20);
    await sleep(30);
    bia1.take(med, doseAt(1));
    bia1.waitOffline();
    await settle([ana1]);
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.stock(med)).toBe(19);
    ana1.undo(med, doseAt(2)); // a dose de antes da contagem: desfazer não cria comprimido
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.stock(med)).toBe(19);
  });

  it('tomar a dose e contar logo em seguida, com internet: a contagem já inclui a dose', async () => {
    const { ana1, phones, patient, med } = await sharedPatient(accounts);
    ana1.take(med, doseAt(1));
    await sleep(20);
    ana1.count(med, 20);
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.stock(med)).toBe(20);
  });

  it('edições de campos diferentes do mesmo remédio não se apagam', async () => {
    const { ana1, ana2, phones, patient, med } = await sharedPatient(accounts);
    ana1.editMed(med, { instructions: 'Em jejum' });
    ana2.editMed(med, { strength: '100 mg', doseAmount: 2 });
    ana1.editPatient(patient, { name: 'Maria Silva' });
    ana2.editPatient(patient, { color: 'verde' });
    await settle([ana1]);
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.med(med)).toMatchObject({ instructions: 'Em jejum', strength: '100 mg', doseAmount: 2 });
    expect(ana1.patient(patient)).toMatchObject({ name: 'Maria Silva', color: 'verde' });
  });

  it('excluir o remédio enquanto a outra registra dose, compra e receita sem internet', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    const other = ana1.addMed(patient, { name: 'Metformina' });
    await settle(phones);
    ana1.removeMed(med);
    bia1.take(med, doseAt(1));
    bia1.buy(med, 30);
    bia1.addRx(med);
    bia1.take(other, doseAt(1));
    bia1.waitOffline();
    await settle([ana1]);
    await settle(phones);
    expectConverged(phones, patient);
    expectNothingLost(phones);
    expect(phones.map((p) => p.hasMed(med))).toEqual([false, false, false]);
    expect(ana1.stock(other)).toBe(29);
  });

  it('encerrar e retomar o tratamento chega aos outros', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    ana1.run(() => ana1.meds.archive(ana1.med(med).id, '2026-12-10'));
    await settle(phones);
    expect(bia1.med(med)).toMatchObject({ archived: true, endedOn: '2026-12-10' });
    ana1.run(() => ana1.meds.unarchive(ana1.med(med).id));
    await settle(phones);
    expect(bia1.med(med)).toMatchObject({ archived: false, endedOn: null });
    expectConverged(phones, patient);
  });

  it('mudar o fuso do paciente vale para os remédios dele em todos os celulares', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    ana1.take(med, doseAt(1));
    ana1.run(() => ana1.profiles.setTimeZone(ana1.patient(patient).id, 'America/Manaus'));
    await settle(phones);
    expect(bia1.med(med).timeZone).toBe('America/Manaus');
    bia1.take(med, doseAt(2, 9));
    await settle(phones);
    expectConverged(phones, patient);
    expectNothingLost(phones);
  });

  it('a convidada tenta o que é só da principal: tudo volta ao que era, com aviso', async () => {
    const { bia1, phones, patient, med } = await sharedPatient(accounts);
    const before = phoneState(bia1, patient);
    bia1.editMed(med, { name: 'Outro nome' });
    bia1.count(med, 3);
    bia1.editPatient(patient, { name: 'Outra' });
    const extra = bia1.addMed(patient, { name: 'Remédio da Bia' });
    const dose = bia1.take(extra, doseAt(1));
    await settle(phones);
    expectConverged(phones, patient);
    expect(phoneState(bia1, patient)).toEqual(before);
    expect(bia1.hasMed(extra)).toBe(false);
    expect(new Set(kinds(bia1))).toEqual(new Set(['rejected']));
    expect(JSON.stringify(bia1.events().map((e) => e.payload))).toContain(dose);
    expectNothingLost(phones);

    bia1.removeMed(med);
    await settle(phones);
    expect(bia1.hasMed(med)).toBe(true);
    expectConverged(phones, patient);
  });

  it('uma operação inválida não trava as outras do mesmo lote e fica guardada no aviso', async () => {
    const { bia1, phones, patient, med } = await sharedPatient(accounts);
    bia1.buy(med, 10);
    const bad = bia1.take(med, doseAt(-5), doseAt(0)); // dose de daqui a cinco dias
    bia1.take(med, doseAt(1));
    await settle(phones);
    expectConverged(phones, patient);
    expectNothingLost(phones);
    expect(kinds(bia1)).toEqual(['rejected']);
    expect(JSON.stringify(bia1.events()[0].payload)).toContain(bad);
    expect(JSON.stringify(bia1.events()[0].payload)).toContain('invalid');
    expect(bia1.logs(med)).toHaveLength(1);
    expect(bia1.stock(med)).toBe(39);
  });
});

describe('rede e relógio', () => {
  it('mudança local enquanto a página está a caminho: a página é descartada e a mudança sobe', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    bia1.take(med, doseAt(2));
    await settle([bia1]);
    let mine = '';
    ana1.net.plan('pull', {
      onReply: () => {
        mine = ana1.take(med, doseAt(1));
        ana1.editMed(med, { instructions: 'Com leite' });
      },
    });
    expect(await status(ana1)).toBe('ok');
    expect(ana1.net.unused).toBe(0);
    expect(ana1.logs(med).map((l) => l.uid)).toContain(mine);
    expect(ana1.med(med).instructions).toBe('Com leite');
    expect(ana1.queue()).toEqual([]);
    await settle(phones);
    expectConverged(phones, patient);
    expect(bia1.stock(med)).toBe(28);
  });

  it('todo tipo de operação entregue duas vezes dá o mesmo resultado', async () => {
    const { ana1, phones, patient, med } = await sharedPatient(accounts);
    const twice = async (action: () => unknown) => {
      action();
      ana1.net.plan('push', 'twice');
      expect(await status(ana1)).toBe('ok');
      expect(ana1.net.unused).toBe(0);
    };
    let extra = '';
    await twice(() => ana1.take(med, doseAt(1)));
    await twice(() => ana1.undo(med, doseAt(1)));
    await twice(() => ana1.buy(med, 10));
    await twice(() => ana1.count(med, 12));
    await twice(() => ana1.addRx(med));
    await twice(() => (extra = ana1.addMed(patient, { name: 'Extra' })));
    await twice(() => ana1.removeMed(extra));
    await twice(() => ana1.editPatient(patient, { color: 'roxo' }));
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.events()).toEqual([]);
    expect(ana1.stock(med)).toBe(12);
  });

  it('mais de 500 versões, com o remédio editado depois das doses e páginas perdidas', async () => {
    const ana1 = await Phone.create('ana1', accounts.ana);
    const patient = ana1.addPatient();
    const med = ana1.addMed(patient, { stockQuantity: 1000 });
    for (let d = 320; d > 0; d--) ana1.take(med, doseAt(d));
    ana1.share(patient);
    await settle([ana1]);
    ana1.editMed(med, { instructions: 'Editado por último' });
    await settle([ana1]);
    expect(readServer(patient)!.patient.version).toBeGreaterThan(600);

    const bia1 = await Phone.create('bia1', accounts.bia);
    await join(accounts.ana, patient, accounts.bia);
    bia1.net.plan('pull', 'after', 1);
    expect(await status(bia1)).toBe('offline');
    await settle([ana1, bia1]);
    expectConverged([ana1, bia1], patient);
    expect(bia1.logs(med)).toHaveLength(320);
    expect(bia1.stock(med)).toBe(680);
  });

  it('sem nada novo, o ciclo não baixa nada', async () => {
    const { ana1 } = await sharedPatient(accounts);
    const before = ana1.net.calls.length;
    expect(await status(ana1)).toBe('ok');
    expect(ana1.net.calls.slice(before)).toEqual(['myPatients']);
  });

  it('pedidos de sincronização simultâneos não enviam nada duas vezes nem esquecem a última mudança', async () => {
    const { ana1, phones, patient, med } = await sharedPatient(accounts);
    ana1.buy(med, 5);
    let late: Promise<unknown> = Promise.resolve();
    ana1.net.plan('pull', {
      onReply: () => {
        ana1.buy(med, 7);
        late = ana1.sync();
      },
    });
    const sent = ana1.net.sent.length;
    await Promise.all([ana1.sync(), ana1.sync()]);
    await late;
    expect(ana1.queue()).toEqual([]);
    expect(ana1.net.sent.length - sent).toBe(2);
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.stock(med)).toBe(42);
  });

  it('login vencido não perde nada', async () => {
    const { ana1, phones, patient, med } = await sharedPatient(accounts);
    const token = ana1.account.token;
    ana1.take(med, doseAt(1));
    ana1.account.token = 'vencido';
    try {
      expect(await status(ana1)).toBe('signed_out');
      expect(ana1.queue()).toHaveLength(1);
      expect(ana1.hasPatient(patient)).toBe(true);
    } finally {
      ana1.account.token = token;
    }
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.stock(med)).toBe(29);
  });

  it.each([
    ['adiantado', 2 * 3_600_000],
    ['atrasado', -2 * 3_600_000],
  ])('relógio %s: a contagem mais recente de verdade é a que vale', async (_name, skew) => {
    const { ana1, ana2, phones, patient, med } = await sharedPatient(accounts);
    ana1.skew = skew;
    ana1.count(med, 11);
    await sleep(1_200); // a correção vem do cabeçalho Date, que só tem precisão de 1 s
    ana2.count(med, 22);
    await settle([ana1]);
    await settle([ana2]);
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.stock(med)).toBe(22);
    await sleep(1_200);
    ana1.count(med, 33);
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana2.stock(med)).toBe(33);
  });

  it('relógio atrasado: a contagem feita sem internet não engole a compra feita depois dela', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    ana1.skew = -3_600_000;
    await ana1.sync();
    ana1.count(med, 10);
    await sleep(1_500);
    bia1.buy(med, 30);
    await settle([bia1]);
    await settle(phones);
    expectConverged(phones, patient);
    expect(serverStock(patient, med)).toBe(40);
  });

  it.each([
    ['atrasado', 'antes da contagem', -3_600_000, 20],
    ['adiantado', 'depois da contagem', 3_600_000, 19],
  ])('relógio %s: corrigir o horário de uma dose dada %s não muda o estoque', async (_name, order, skew, stock) => {
    const { ana1, ana2, phones, patient, med } = await sharedPatient(accounts);
    ana1.skew = skew;
    if (order === 'antes da contagem') ana2.take(med, doseAt(1));
    else ana2.count(med, 20);
    await sleep(20);
    if (order === 'antes da contagem') ana2.count(med, 20);
    else ana2.take(med, doseAt(1));
    ana2.waitOffline(); // para a dose entrar no momento em que foi dada
    await settle([ana2]);
    await settle(phones);
    expect(ana1.stock(med)).toBe(stock);

    ana1.take(med, doseAt(1), doseAt(1, 9));
    expect(ana1.stock(med)).toBe(stock);
    ana1.waitOffline();
    await settle(phones);
    expectConverged(phones, patient);
    expect(ana1.logs(med)[0].takenAt).toEqual(doseAt(1, 9));
    expect(serverStock(patient, med)).toBe(stock);
  });
});

describe('receitas e fotos', () => {
  const rx = (phone: Phone, uid: string) => phone.db.select().from(prescriptions).where(eq(prescriptions.uid, uid)).get()!;

  it('a foto sobe com a receita e é baixada nos outros celulares, apesar das quedas', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    const uid = ana1.addRx(med, '2026-12-01', JPEG);
    ana1.net.plan('uploadPhoto', 'after');
    expect(await status(ana1)).toBe('offline');
    const uri = rx(ana1, uid).photoUri;
    await settle([ana1]);
    expect(rx(ana1, uid)).toMatchObject({ photoUri: uri, photoPath: `${patient}/${uid}.jpg` });

    bia1.net.plan('downloadPhoto', 'before');
    expect(await status(bia1)).toBe('ok'); // a foto que falhou não falha o ciclo
    expect(rx(bia1, uid)).toMatchObject({ photoUri: null, photoPath: `${patient}/${uid}.jpg` });
    await settle(phones);
    for (const phone of phones) expect([...phone.files.get(rx(phone, uid).photoUri!)!]).toEqual([...JPEG]);
    expectConverged(phones, patient);
  });

  it('quem perde o acesso perde também os arquivos das fotos, e só eles', async () => {
    const { ana1, bia1, phones, patient, med, biaMember } = await sharedPatient(accounts);
    const own = bia1.addMed(bia1.addPatient('Filho da Bia'));
    const ownRx = bia1.addRx(own, '2026-12-01', JPEG);
    const downloaded = ana1.addRx(med, '2026-12-01', JPEG);
    const sent = bia1.addRx(med, '2026-12-02', JPEG);
    await settle(phones);
    await settle(phones);
    const gone = [downloaded, sent].map((uid) => rx(bia1, uid).photoUri!);
    for (const uri of gone) expect(bia1.files.has(uri)).toBe(true);
    await accounts.ana.rpc('remove_member', { p_patient: patient, p_member: biaMember });
    expect(await status(bia1)).toBe('ok');
    expect([...bia1.files.keys()]).toEqual([rx(bia1, ownRx).photoUri]);
    await settle([ana1]);
    expect(ana1.files.size).toBe(2);
  });

  it('arquivo perdido: a receita segue sem foto', async () => {
    const { ana1, phones, patient, med } = await sharedPatient(accounts);
    const uid = ana1.addRx(med, '2026-12-01', JPEG);
    ana1.files.clear();
    await settle(phones);
    expectConverged(phones, patient);
    expect(rx(phones[2], uid)).toMatchObject({ photoUri: null, photoPath: null });
    // A pessoa fica sabendo que a foto não foi: é o único aviso.
    expect(ana1.events()).toMatchObject([{ kind: 'photo_not_sent', payload: { prescription: uid } }]);
  });

  it('duas receitas com a mesma data: a vigente é a mesma em todos os celulares', async () => {
    const { ana1, bia1, phones, patient, med } = await sharedPatient(accounts);
    ana1.addRx(med, '2026-12-01');
    bia1.addRx(med, '2026-12-01');
    await settle([bia1]);
    await settle(phones);
    expectConverged(phones, patient);
    const current = phones.map((p) => p.rx.current(p.med(med).id)!.uid);
    expect(new Set(current).size).toBe(1);
  });
});
