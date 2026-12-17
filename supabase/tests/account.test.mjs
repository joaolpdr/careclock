// Conta: aceite dos termos e o paciente "eu" (docs/CONTA.md, itens 1 e 2; contrato em docs/SERVIDOR.md).
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

import { CONSENT_VERSION, deleteUser, http, join, newUser, patientData, pullAll, sql, uuid } from './helpers.mjs';

const people = [];
async function person(name, options) {
  const user = await newUser(name, options);
  people.push(user);
  return user;
}

after(async () => {
  for (const user of people) {
    try {
      for (const p of await user.rpc('my_patients')) if (p.role === 'PRINCIPAL') await user.rpc('delete_patient', { p_patient: p.patient_id });
    } catch {
      // limpeza: a falha já apareceu nos testes
    }
  }
  for (const user of people) await deleteUser(user).catch(() => {});
});

const call = (user, fn, args = {}) => (user ? user.http('POST', `/rest/v1/rpc/${fn}`, { body: args }) : http('POST', `/rest/v1/rpc/${fn}`, { body: args }));
const show = (res) => `${res.status} ${JSON.stringify(res.data)?.slice(0, 300)}`;
const consents = (user) => sql(`select version, accepted_at from private.consents where user_id = '${user.id}' order by version`);
const create = (user, over = {}) => user.rpc('create_patient', { p_id: uuid(), p_display_name: user.name, p_data: patientData(), ...over });
const mine = async (user) => Object.fromEntries((await user.rpc('my_patients')).map((p) => [p.patient_id, p]));
const selfOf = async (user) => (await user.rpc('my_patients')).filter((p) => p.is_self).map((p) => p.patient_id);

function expectError(res, code, label) {
  assert.ok(!res.ok, `${label}: deveria ser recusado com ${code}, mas veio ${show(res)}`);
  assert.equal(res.data?.message, code, `${label}: erro errado (${show(res)})`);
}

describe('aceite dos termos', () => {
  test('sem aceite, create_patient dá consent_required (direto e em lote) e nada é criado', async () => {
    const ana = await person('Ana', { consent: false });
    const id = uuid();
    const args = { p_id: id, p_display_name: 'Ana', p_data: patientData() };
    expectError(await call(ana, 'create_patient', args), 'consent_required', 'direto');
    expectError(await call(ana, 'create_patient', { ...args, p_is_self: true }), 'consent_required', 'direto, eu');
    assert.deepEqual(await ana.rpc('push', { p_operations: [{ fn: 'create_patient', args }] }), [{ error: 'consent_required' }]);
    assert.deepEqual(sql(`select id from public.patients where id = '${id}'`), []);
    assert.deepEqual(await ana.rpc('my_patients'), []);

    assert.deepEqual(await ana.rpc('record_consent', { p_version: CONSENT_VERSION }), { status: 'ok' });
    assert.equal((await ana.rpc('create_patient', args)).status, 'ok', 'depois do aceite');
  });

  test('qualquer versão aceita libera a criação', async () => {
    const beto = await person('Beto', { consent: false });
    await beto.rpc('record_consent', { p_version: 'conta-2025-01' });
    assert.equal((await create(beto)).status, 'ok');
  });

  test('repetir não faz nada e mantém a data do primeiro aceite', async () => {
    const caio = await person('Caio', { consent: false });
    assert.deepEqual(await caio.rpc('record_consent', { p_version: CONSENT_VERSION }), { status: 'ok' });
    const [first] = consents(caio);
    assert.deepEqual(await caio.rpc('record_consent', { p_version: CONSENT_VERSION }), { status: 'ok' });
    assert.deepEqual(consents(caio), [first]);
    assert.equal(first.version, CONSENT_VERSION);
  });

  test('versão vazia, só espaços, longa demais ou nula é invalid', async () => {
    const dani = await person('Dani', { consent: false });
    for (const p_version of [null, '', '   ', 'x'.repeat(41)]) expectError(await call(dani, 'record_consent', { p_version }), 'invalid', JSON.stringify(p_version));
    assert.deepEqual(consents(dani), []);
    assert.deepEqual(await dani.rpc('record_consent', { p_version: 'x'.repeat(40) }), { status: 'ok' }, '40 caracteres cabem');
  });

  test('no máximo 20 versões por conta; repetir uma delas continua ok', async () => {
    const eva = await person('Eva', { consent: false });
    for (let i = 0; i < 20; i++) await eva.rpc('record_consent', { p_version: `v${i}` });
    expectError(await call(eva, 'record_consent', { p_version: 'v20' }), 'limit', '21ª versão');
    assert.deepEqual(await eva.rpc('record_consent', { p_version: 'v3' }), { status: 'ok' });
    assert.equal(consents(eva).length, 20);
  });

  test('sem login é recusado por falta de privilégio', async () => {
    const res = await call(null, 'record_consent', { p_version: CONSENT_VERSION });
    assert.ok([401, 403].includes(res.status) && res.data?.code === '42501', show(res));
  });

  test('não passa pelo envio em lote', async () => {
    const fabi = await person('Fabi', { consent: false });
    assert.deepEqual(await fabi.rpc('push', { p_operations: [{ fn: 'record_consent', args: { p_version: CONSENT_VERSION } }] }), [{ error: 'invalid' }]);
    assert.deepEqual(consents(fabi), []);
  });

  test('ninguém lê os aceites pela API, nem os próprios', async () => {
    const gil = await person('Gil');
    for (const [who, user] of [['Gil', gil], ['sem login', null]]) {
      const plain = await (user ? user.http('GET', '/rest/v1/consents') : http('GET', '/rest/v1/consents'));
      assert.ok(!plain.ok, `${who}: ${show(plain)}`);
      const headers = { 'Accept-Profile': 'private' };
      const priv = await (user ? user.http('GET', '/rest/v1/consents', { headers }) : http('GET', '/rest/v1/consents', { headers }));
      assert.equal(priv.status, 406, `${who}, esquema private: ${show(priv)}`);
    }
    // A resposta de record_consent não diz nada sobre outras contas.
    assert.deepEqual(await gil.rpc('record_consent', { p_version: CONSENT_VERSION }), { status: 'ok' });
  });

  test('apagar a conta apaga os aceites', async () => {
    const hugo = await newUser('Hugo');
    assert.equal(consents(hugo).length, 1);
    await deleteUser(hugo);
    assert.deepEqual(consents(hugo), []);
  });
});

describe('o paciente "eu"', () => {
  test('my_patients devolve is_self; o padrão é falso', async () => {
    const ivo = await person('Ivo');
    const self = uuid();
    await create(ivo, { p_id: self, p_is_self: true });
    const other = uuid();
    await create(ivo, { p_id: other });
    const nulo = uuid();
    await create(ivo, { p_id: nulo, p_is_self: null });
    const list = await mine(ivo);
    assert.equal(list[self].is_self, true);
    assert.equal(list[other].is_self, false);
    assert.equal(list[nulo].is_self, false, 'nulo vale falso');
    assert.deepEqual(Object.keys(list[self]).sort(), ['is_self', 'member_id', 'patient_id', 'role', 'version']);
  });

  test('um segundo "eu" dá self_exists, direto e em lote, sem criar nada', async () => {
    const jade = await person('Jade');
    const self = uuid();
    await create(jade, { p_id: self, p_is_self: true });
    const second = uuid();
    expectError(await call(jade, 'create_patient', { p_id: second, p_display_name: 'Jade', p_data: patientData(), p_is_self: true }), 'self_exists', 'direto');
    const batch = await jade.rpc('push', { p_operations: [{ fn: 'create_patient', args: { p_id: second, p_display_name: 'Jade', p_data: patientData(), p_is_self: true } }] });
    assert.deepEqual(batch, [{ error: 'self_exists' }]);
    assert.deepEqual(sql(`select id from public.patients where id = '${second}'`), []);
    assert.deepEqual(await selfOf(jade), [self]);
  });

  test('reenviar a criação do "eu" devolve o mesmo resultado', async () => {
    const kaio = await person('Kaio');
    const args = { p_id: uuid(), p_display_name: 'Kaio', p_data: patientData(), p_is_self: true };
    const first = await kaio.rpc('create_patient', args);
    assert.deepEqual(await kaio.rpc('create_patient', args), first);
    const [again] = await kaio.rpc('push', { p_operations: [{ fn: 'create_patient', args }] });
    assert.deepEqual(again, first);
    assert.deepEqual(await selfOf(kaio), [args.p_id]);
  });

  test('em lote, p_is_self também vale', async () => {
    const lia = await person('Lia');
    const id = uuid();
    const [res] = await lia.rpc('push', { p_operations: [{ fn: 'create_patient', args: { p_id: id, p_display_name: 'Lia', p_data: patientData(), p_is_self: true } }] });
    assert.equal(res.status, 'ok');
    assert.deepEqual(await selfOf(lia), [id]);
  });

  test('duas criações simultâneas de "eu": só uma passa', async () => {
    const malu = await person('Malu');
    const ids = Array.from({ length: 4 }, () => uuid());
    const results = await Promise.all(ids.map((p_id) => call(malu, 'create_patient', { p_id, p_display_name: 'Malu', p_data: patientData(), p_is_self: true })));
    assert.equal(results.filter((r) => r.ok).length, 1, results.map(show).join('\n'));
    for (const r of results.filter((x) => !x.ok)) assert.equal(r.data?.message, 'self_exists');
    assert.equal((await selfOf(malu)).length, 1);
  });

  test('não vaza para outro membro: nem em my_patients, nem em pull_changes, nem na tabela', async () => {
    const nina = await person('Nina');
    const otto = await person('Otto');
    const self = uuid();
    await create(nina, { p_id: self, p_is_self: true });
    await join(nina, self, otto);
    assert.equal((await mine(otto))[self].is_self, false, 'Otto não vê o "eu" de Nina');
    for (const user of [nina, otto]) {
      const all = await pullAll(user, self);
      assert.ok(!JSON.stringify(all).includes('is_self'), `${user.name}: pull_changes traz is_self`);
      const members = await user.http('GET', `/rest/v1/members?select=id,role,display_name&patient_id=eq.${self}`);
      assert.ok(members.ok && members.data.length === 2, show(members));
      assert.ok(!JSON.stringify(members.data).includes('is_self'), `${user.name}: a tabela members traz is_self`);
      const res = await user.http('GET', '/rest/v1/self_patients');
      assert.ok(!res.ok, `${user.name}: lê self_patients (${show(res)})`);
    }
  });

  test('apagar o paciente "eu" libera um novo', async () => {
    const pia = await person('Pia');
    const self = uuid();
    await create(pia, { p_id: self, p_is_self: true });
    await pia.rpc('delete_patient', { p_patient: self });
    const next = uuid();
    await create(pia, { p_id: next, p_is_self: true });
    assert.deepEqual(await selfOf(pia), [next]);
  });

  test('passar o papel, sair ou ser removido libera um novo; voltar a ser principal não devolve a marca', async () => {
    const quim = await person('Quim');
    const rita = await person('Rita');
    const self = uuid();
    await create(quim, { p_id: self, p_is_self: true });
    const ritaMember = await join(quim, self, rita);
    const quimMember = (await mine(quim))[self].member_id;

    await quim.rpc('transfer_principal', { p_patient: self, p_member: ritaMember });
    assert.deepEqual(await selfOf(quim), [], 'depois de passar o papel');
    assert.deepEqual(await selfOf(rita), [], 'quem recebe o papel não vira "eu"');
    await rita.rpc('transfer_principal', { p_patient: self, p_member: quimMember });
    assert.deepEqual(await selfOf(quim), [], 'voltar a ser principal não devolve a marca');

    const second = uuid();
    await create(quim, { p_id: second, p_is_self: true });
    assert.deepEqual(await selfOf(quim), [second]);

    // Sair (como convidado, depois de passar o papel) e ser removido também liberam.
    const third = uuid();
    await quim.rpc('transfer_principal', { p_patient: self, p_member: ritaMember });
    await quim.rpc('leave_patient', { p_patient: self });
    assert.deepEqual(await selfOf(quim), [second], 'sair de outro paciente não mexe no "eu"');
    await quim.rpc('delete_patient', { p_patient: second });
    await create(quim, { p_id: third, p_is_self: true });
    assert.deepEqual(await selfOf(quim), [third]);
  });

  test('a marca some quando a pessoa deixa de ser principal ativa, por qualquer caminho', async () => {
    // Remover e sair só valem para convidados; a regra do banco cobre todos os caminhos de uma vez.
    const sara = await person('Sara');
    const tito = await person('Tito');
    const self = uuid();
    await create(sara, { p_id: self, p_is_self: true });
    const titoMember = await join(sara, self, tito);
    await sara.rpc('transfer_principal', { p_patient: self, p_member: titoMember });
    const saraMember = (await mine(sara))[self].member_id;
    await tito.rpc('remove_member', { p_patient: self, p_member: saraMember });
    assert.deepEqual(sql(`select user_id from private.self_patients where user_id = '${sara.id}'`), []);
    await create(sara, { p_is_self: true });
    assert.equal((await selfOf(sara)).length, 1);
  });
});
