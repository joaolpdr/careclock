// Convites, entrada, saída e troca do cuidador principal segundo docs/SERVIDOR.md.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONSENT_VERSION, deleteUser, exec, join, newPatient, newUser, pullAll, sql, uuid } from './helpers.mjs';

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const FORMAT = new RegExp(`^[${ALPHABET}]{4}-[${ALPHABET}]{4}$`);
const HOUR = 3_600_000;

const times = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const tally = (results) => results.reduce((all, { status }) => ({ ...all, [status]: (all[status] ?? 0) + 1 }), {});
/** Como a chamada terminou: o `status` ou o código do erro. */
const outcome = (promise) => promise.then((r) => ({ ...r, status: r?.status ?? 'ok' }), (error) => ({ status: error.message }));
const fails = (promise, code, what = 'chamada') =>
  assert.rejects(promise, (error) => {
    assert.equal(error.message, code, `${what}: erro inesperado`);
    return true;
  }, `${what}: devia ser recusada com '${code}'`);

const randomCode = () => {
  const letters = Array.from({ length: 8 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
};

const invite = (user, patientId) => user.rpc('create_invite', { p_patient: patientId });
const preview = (user, code) => user.rpc('preview_invite', { p_code: code });
const accept = (user, code, name = user.name) => user.rpc('accept_invite', { p_code: code, p_display_name: name });
const pending = (user, patientId) => user.rpc('list_invites', { p_patient: patientId });
const transfer = (user, patientId, memberId) => user.rpc('transfer_principal', { p_patient: patientId, p_member: memberId });

/** Faz o tempo passar para um convite ou para as tentativas de uma pessoa. Se os nomes no esquema `private` mudarem, é só aqui. */
const ageInvite = (inviteId, hours) =>
  exec(`update private.invites set created_at = created_at - interval '${hours} hours', expires_at = expires_at - interval '${hours} hours' where id = '${inviteId}'`);
const ageAttempts = (user, minutes) => exec(`update private.invite_attempts set at = at - interval '${minutes} minutes' where user_id = '${user.id}'`);

const membersOf = (patientId) => sql(`select * from public.members where patient_id = '${patientId}'`);
function assertOnePrincipal(patientId, what) {
  const principals = membersOf(patientId).filter((m) => m.role === 'PRINCIPAL' && !m.removed_at);
  assert.equal(principals.length, 1, `${what}: ${principals.length} principais ativos`);
  return principals[0];
}

async function setup(guests = []) {
  const owner = await newUser('Joao');
  const p = await newPatient(owner);
  const people = [];
  for (const name of guests) {
    const user = await newUser(name);
    user.memberId = await join(owner, p.patientId, user);
    people.push(user);
  }
  owner.memberId = p.memberId;
  return { ...p, owner, people };
}

async function failTimes(user, n) {
  for (let i = 0; i < n; i++) {
    const r = await (i % 2 ? accept(user, randomCode()) : preview(user, randomCode()));
    assert.equal(r.status, 'invalid_code', `tentativa ${i + 1}`);
  }
}

// ───────────────────────── Código ─────────────────────────

test('o código tem o formato combinado, vale 48 h e não fica guardado no banco', async () => {
  const t = await setup();
  const codes = [];
  for (let i = 0; i < 10; i++) {
    const r = await invite(t.owner, t.patientId);
    assert.equal(r.status, 'ok');
    assert.match(r.code, FORMAT);
    assert.ok(Math.abs(new Date(r.expires_at) - Date.now() - 48 * HOUR) < 5 * 60_000, `vence em ${r.expires_at}`);
    codes.push(r.code);
  }
  assert.equal(new Set(codes).size, 10);
  const stored = JSON.stringify(sql(`select t::text from private.invites t where patient_id = '${t.patientId}'`));
  for (const code of codes) {
    assert.ok(!stored.includes(code) && !stored.includes(code.replace('-', '')), 'o código aparece no banco');
  }
});

test('o código digitado de outras formas é aceito', async () => {
  const t = await setup();
  const guest = await newUser('Carla');
  const { code } = await invite(t.owner, t.patientId);
  const plain = code.replace('-', '');
  const variants = [code, code.toLowerCase(), plain, plain.toLowerCase(), `  ${code}  `, code.replace('-', ' '), code.replace('-', ' - '), [...plain].join(' '), `${plain.slice(0, 2)}${plain.slice(2).toLowerCase()}`];
  for (const typed of variants) {
    assert.deepEqual(await preview(guest, typed), { status: 'ok', patient_name: 'Maria', invited_by: 'Joao' }, `digitado "${typed}"`);
  }
  assert.equal((await accept(guest, ` ${plain.toLowerCase()} `)).status, 'ok');
});

test('texto que não é código é só um código inválido', async () => {
  const guest = await newUser('Carla');
  for (const code of ['', '-', 'ABC', 'x'.repeat(100_000), "' or 1=1 --", '💊💊💊💊-💊💊💊💊']) {
    assert.equal((await preview(guest, code)).status, 'invalid_code', code.slice(0, 20));
  }
});

// ───────────────────────── Aceite ─────────────────────────

test('quem aceita entra como convidado, com o nome escolhido', async () => {
  const t = await setup();
  const guest = await newUser('Carla');
  const { code } = await invite(t.owner, t.patientId);
  const r = await accept(guest, code, 'Carla Souza');
  assert.equal(r.status, 'ok');
  assert.equal(r.patient_id, t.patientId);
  const [mine] = await guest.rpc('my_patients');
  assert.equal(mine.patient_id, t.patientId);
  assert.equal(mine.member_id, r.member_id);
  assert.equal(mine.role, 'CAREGIVER');
  const { members } = await pullAll(t.owner, t.patientId);
  assert.equal(members.find((m) => m.id === r.member_id).display_name, 'Carla Souza');
});

test('o convite serve uma vez só', async () => {
  const t = await setup();
  const [carla, rita] = [await newUser('Carla'), await newUser('Rita')];
  const { code } = await invite(t.owner, t.patientId);
  assert.equal((await accept(carla, code)).status, 'ok');
  assert.equal((await preview(rita, code)).status, 'invalid_code');
  assert.equal((await accept(rita, code)).status, 'invalid_code');
  assert.deepEqual(await rita.rpc('my_patients'), []);
  assert.deepEqual(await pending(t.owner, t.patientId), []);
});

test('várias pessoas aceitando o mesmo convite ao mesmo tempo: só uma entra', async () => {
  const t = await setup();
  const people = await times(6, (i) => newUser(`Pessoa${i}`));
  let inside = 0;
  for (let round = 0; round < 4; round++) {
    const outside = [];
    for (const p of people) if ((await p.rpc('my_patients')).length === 0) outside.push(p);
    const { code } = await invite(t.owner, t.patientId);
    const results = await Promise.all(outside.map((p) => accept(p, code)));
    assert.deepEqual(tally(results), { ok: 1, invalid_code: outside.length - 1 }, `rodada ${round}`);
    inside += 1;
    assert.equal(membersOf(t.patientId).length, 1 + inside);
  }
});

test('a mesma pessoa aceitando várias vezes ao mesmo tempo vira um membro só', async () => {
  const t = await setup();
  const guest = await newUser('Carla');
  const { code } = await invite(t.owner, t.patientId);
  const results = await times(8, () => accept(guest, code));
  assert.ok(results.some((r) => r.status === 'ok'));
  assert.equal(membersOf(t.patientId).filter((m) => m.user_id === guest.id).length, 1);
  assert.equal((await guest.rpc('my_patients')).length, 1);
});

test('a mesma pessoa com dois convites ao mesmo tempo entra uma vez e só gasta um', async () => {
  const t = await setup();
  const guest = await newUser('Carla');
  const codes = [(await invite(t.owner, t.patientId)).code, (await invite(t.owner, t.patientId)).code];
  const results = await Promise.all(codes.map((code) => accept(guest, code)));
  assert.deepEqual(tally(results), { ok: 1, already_member: 1 });
  assert.equal((await pending(t.owner, t.patientId)).length, 1);
});

test('already_member não gasta o convite', async () => {
  const t = await setup(['Carla']);
  const rita = await newUser('Rita');
  const { code } = await invite(t.owner, t.patientId);
  assert.equal((await accept(t.people[0], code)).status, 'already_member');
  assert.equal((await accept(t.owner, code)).status, 'already_member');
  assert.equal(assertOnePrincipal(t.patientId, 'principal aceita o próprio convite').id, t.owner.memberId);
  assert.equal((await pending(t.owner, t.patientId)).length, 1);
  assert.equal((await accept(rita, code)).status, 'ok');
});

test('convite vencido não vale, não aparece na lista e 47 h ainda valem', async () => {
  const t = await setup();
  const guest = await newUser('Carla');
  const r = await invite(t.owner, t.patientId);
  ageInvite(r.invite_id, 47);
  assert.equal((await preview(guest, r.code)).status, 'ok');
  ageInvite(r.invite_id, 2);
  assert.equal((await preview(guest, r.code)).status, 'invalid_code');
  assert.equal((await accept(guest, r.code)).status, 'invalid_code');
  assert.deepEqual(await pending(t.owner, t.patientId), []);
});

test('convite cancelado não vale mais; cancelar de novo dá no mesmo', async () => {
  const t = await setup();
  const guest = await newUser('Carla');
  const keep = await invite(t.owner, t.patientId);
  const r = await invite(t.owner, t.patientId);
  const list = await pending(t.owner, t.patientId);
  assert.deepEqual(list.map((i) => i.invite_id).sort(), [keep.invite_id, r.invite_id].sort());
  for (const item of list) assert.deepEqual(Object.keys(item).sort(), ['created_at', 'expires_at', 'invite_id']);
  for (let i = 0; i < 2; i++) assert.equal((await t.owner.rpc('revoke_invite', { p_invite: r.invite_id })).status, 'ok');
  assert.equal((await preview(guest, r.code)).status, 'invalid_code');
  assert.equal((await accept(guest, r.code)).status, 'invalid_code');
  assert.deepEqual((await pending(t.owner, t.patientId)).map((i) => i.invite_id), [keep.invite_id]);
  assert.equal((await accept(guest, keep.code)).status, 'ok');
});

test('quem foi removido volta com novo convite e recupera o mesmo member_id', async () => {
  const t = await setup(['Carla']);
  const [carla] = t.people;
  for (const leave of [() => t.owner.rpc('remove_member', { p_patient: t.patientId, p_member: carla.memberId }), () => carla.rpc('leave_patient', { p_patient: t.patientId })]) {
    assert.equal((await leave()).status, 'ok');
    assert.deepEqual(await carla.rpc('my_patients'), []);
    const gone = membersOf(t.patientId).find((m) => m.id === carla.memberId);
    assert.ok(gone.removed_at, 'a linha fica, marcada como removida');
    assert.equal(await join(t.owner, t.patientId, carla), carla.memberId);
    const [mine] = await carla.rpc('my_patients');
    assert.equal(mine.member_id, carla.memberId);
    assert.equal(mine.role, 'CAREGIVER');
    assert.equal(membersOf(t.patientId).length, 2);
  }
});

test('ex-principal removido volta como convidado', async () => {
  const t = await setup(['Carla']);
  const [carla] = t.people;
  await transfer(t.owner, t.patientId, carla.memberId);
  await carla.rpc('remove_member', { p_patient: t.patientId, p_member: t.owner.memberId });
  assert.equal(await join(carla, t.patientId, t.owner), t.owner.memberId);
  assert.equal((await t.owner.rpc('my_patients'))[0].role, 'CAREGIVER');
  assert.equal(assertOnePrincipal(t.patientId, 'volta do ex-principal').id, carla.memberId);
});

// ───────────────────────── Tentativas ─────────────────────────

test('depois de 10 códigos errados, nem o código certo funciona, até passar uma hora', async () => {
  const t = await setup();
  const [carla, rita] = [await newUser('Carla'), await newUser('Rita')];
  const { code } = await invite(t.owner, t.patientId);
  await failTimes(carla, 10);
  for (const again of [preview(carla, randomCode()), preview(carla, code), accept(carla, code)]) assert.equal((await again).status, 'too_many_attempts');
  assert.deepEqual(await carla.rpc('my_patients'), []);
  // O limite é por pessoa.
  assert.equal((await preview(rita, code)).status, 'ok');
  ageAttempts(carla, 50);
  assert.equal((await preview(carla, code)).status, 'too_many_attempts', '50 minutos depois');
  ageAttempts(carla, 11);
  assert.equal((await accept(carla, code)).status, 'ok', '61 minutos depois');
});

test('nove erros ainda deixam entrar, e acertos não contam como erro', async () => {
  const t = await setup();
  const guest = await newUser('Carla');
  const { code } = await invite(t.owner, t.patientId);
  for (let i = 0; i < 12; i++) assert.equal((await preview(guest, code)).status, 'ok', `consulta ${i + 1}`);
  await failTimes(guest, 9);
  assert.equal((await accept(guest, code)).status, 'ok');
});

test('30 tentativas erradas em paralelo: só 10 chegam a ser conferidas', async () => {
  const guest = await newUser('Carla');
  const results = await times(30, (i) => (i % 2 ? accept(guest, randomCode()) : preview(guest, randomCode())));
  assert.deepEqual(tally(results), { invalid_code: 10, too_many_attempts: 20 });
});

// ───────────────────────── Convites pendentes ─────────────────────────

test('no máximo 10 convites pendentes; cancelar, usar ou vencer abre vaga', async () => {
  const t = await setup();
  const guest = await newUser('Carla');
  const all = [];
  for (let i = 0; i < 10; i++) all.push(await invite(t.owner, t.patientId));
  const full = (what) => fails(invite(t.owner, t.patientId), 'limit', what);
  await full('11º convite');
  await t.owner.rpc('revoke_invite', { p_invite: all[0].invite_id });
  await invite(t.owner, t.patientId);
  await full('depois de cancelar um');
  await accept(guest, all[1].code);
  await invite(t.owner, t.patientId);
  await full('depois de usar um');
  ageInvite(all[2].invite_id, 49);
  await invite(t.owner, t.patientId);
  await full('depois de vencer um');
});

test('25 convites criados em paralelo: exatamente 10 passam', async () => {
  const t = await setup();
  const results = await times(25, () => outcome(invite(t.owner, t.patientId)));
  assert.deepEqual(tally(results), { ok: 10, limit: 15 });
  assert.equal((await pending(t.owner, t.patientId)).length, 10);
});

test('no máximo 20 membros por paciente, também com aceites simultâneos', async () => {
  const t = await setup();
  const people = await times(22, (i) => newUser(`Pessoa${i}`));
  const results = [];
  for (let from = 0; from < 22; from += 10) {
    const group = people.slice(from, from + 10);
    const codes = [];
    while (codes.length < group.length) codes.push((await invite(t.owner, t.patientId)).code);
    results.push(...(await Promise.all(group.map((p, i) => outcome(accept(p, codes[i]))))));
  }
  assert.deepEqual(tally(results), { ok: 19, limit: 3 });
  assert.equal(membersOf(t.patientId).filter((m) => !m.removed_at).length, 20);
});

// ───────────────────────── Papel de principal ─────────────────────────

test('passar o papel troca os dois papéis e cancela os convites pendentes', async () => {
  const t = await setup(['Carla']);
  const [carla] = t.people;
  const guest = await newUser('Rita');
  const { code } = await invite(t.owner, t.patientId);
  assert.equal((await transfer(t.owner, t.patientId, carla.memberId)).status, 'ok');
  assert.equal(assertOnePrincipal(t.patientId, 'transferência').id, carla.memberId);
  assert.equal((await t.owner.rpc('my_patients'))[0].role, 'CAREGIVER');
  assert.equal((await carla.rpc('my_patients'))[0].role, 'PRINCIPAL');
  assert.deepEqual(await pending(carla, t.patientId), []);
  assert.equal((await accept(guest, code)).status, 'invalid_code');
  await fails(invite(t.owner, t.patientId), 'forbidden', 'ex-principal convida');
});

test('não dá para passar o papel a quem saiu, a desconhecido ou a membro de outro paciente', async () => {
  const t = await setup(['Carla']);
  const other = await setup(['Rita']);
  const [carla] = t.people;
  await carla.rpc('leave_patient', { p_patient: t.patientId });
  for (const id of [carla.memberId, uuid(), other.people[0].memberId]) {
    await assert.rejects(transfer(t.owner, t.patientId, id));
    assert.equal(assertOnePrincipal(t.patientId, 'transferência recusada').id, t.owner.memberId);
  }
  await outcome(transfer(t.owner, t.patientId, t.owner.memberId));
  assert.equal(assertOnePrincipal(t.patientId, 'transferência para si').id, t.owner.memberId);
});

test('o principal não sai nem se remove', async () => {
  const t = await setup(['Carla']);
  await fails(t.owner.rpc('leave_patient', { p_patient: t.patientId }), 'forbidden');
  await fails(t.owner.rpc('remove_member', { p_patient: t.patientId, p_member: t.owner.memberId }), 'forbidden');
  assertOnePrincipal(t.patientId, 'principal tenta sair');
});

test('transferências simultâneas para pessoas diferentes: uma só vale', async () => {
  for (let round = 0; round < 3; round++) {
    const t = await setup(['Carla', 'Rita', 'Pedro', 'Ana']);
    const results = await times(12, (i) => outcome(transfer(t.owner, t.patientId, t.people[i % 4].memberId)));
    const ok = results.filter((r) => r.status === 'ok').length;
    assert.ok(ok >= 1, `nenhuma passou: ${JSON.stringify(tally(results))}`);
    assert.deepEqual(Object.keys(tally(results)).filter((k) => !['ok', 'forbidden'].includes(k)), [], JSON.stringify(tally(results)));
    assert.equal(ok, 1, 'quem já passou o papel não passa de novo');
    assert.notEqual(assertOnePrincipal(t.patientId, `rodada ${round}`).id, t.owner.memberId);
  }
});

test('transferir enquanto a pessoa sai ou é removida nunca deixa o paciente sem principal', async () => {
  for (let round = 0; round < 8; round++) {
    const t = await setup(['Carla', 'Rita']);
    const [carla, rita] = t.people;
    const moves = [
      () => transfer(t.owner, t.patientId, carla.memberId),
      () => carla.rpc('leave_patient', { p_patient: t.patientId }),
      () => t.owner.rpc('remove_member', { p_patient: t.patientId, p_member: carla.memberId }),
      () => transfer(t.owner, t.patientId, rita.memberId),
      () => transfer(carla, t.patientId, rita.memberId),
      () => rita.rpc('leave_patient', { p_patient: t.patientId }),
    ];
    const order = moves.map((_, i) => moves[(i + round) % moves.length]);
    const results = await Promise.all(order.map((move) => outcome(move())));
    for (const r of results) assert.ok(['ok', 'forbidden', 'not_found', 'invalid'].includes(r.status), `resultado inesperado: ${r.status}`);
    assertOnePrincipal(t.patientId, `rodada ${round}: ${results.map((r) => r.status)}`);
  }
});

test('convites criados enquanto o papel é passado não sobrevivem', async () => {
  for (let round = 0; round < 5; round++) {
    const t = await setup(['Carla']);
    const [carla] = t.people;
    const [moved, ...invites] = await Promise.all([outcome(transfer(t.owner, t.patientId, carla.memberId)), ...Array.from({ length: 6 }, () => outcome(invite(t.owner, t.patientId)))]);
    assert.equal(moved.status, 'ok');
    for (const r of invites) assert.ok(['ok', 'forbidden'].includes(r.status), r.status);
    assert.deepEqual(await pending(carla, t.patientId), [], `rodada ${round}`);
  }
});

test('aceitar enquanto o convite é cancelado: ou entrou, ou o convite não valeu', async () => {
  for (let round = 0; round < 5; round++) {
    const t = await setup();
    const guest = await newUser('Carla');
    const { code, invite_id } = await invite(t.owner, t.patientId);
    const [accepted] = await Promise.all([accept(guest, code), outcome(t.owner.rpc('revoke_invite', { p_invite: invite_id }))]);
    assert.ok(['ok', 'invalid_code'].includes(accepted.status));
    assert.equal((await guest.rpc('my_patients')).length, accepted.status === 'ok' ? 1 : 0);
    assert.deepEqual(await pending(t.owner, t.patientId), []);
  }
});

// ───────────────────────── Revisão de 15/12 ─────────────────────────

test('aceitar exige o aceite dos termos: consent_required, sem gastar o convite nem contar tentativa', async () => {
  const t = await setup();
  const novo = await newUser('Davi', { consent: false });
  const { code } = await invite(t.owner, t.patientId);
  assert.equal((await preview(novo, code)).status, 'ok', 'ver o convite antes de aceitar os termos continua possível');
  await fails(accept(novo, code), 'consent_required', 'sem aceite');
  await fails(accept(novo, randomCode()), 'consent_required', 'sem aceite, código errado');
  assert.equal(sql(`select count(*)::int as n from private.invite_attempts where user_id = '${novo.id}'`)[0].n, 0, 'contou tentativa');
  assert.equal((await pending(t.owner, t.patientId)).length, 1, 'o convite foi gasto');
  assert.ok(!membersOf(t.patientId).some((m) => m.display_name === 'Davi'), 'entrou sem aceite');
  await novo.rpc('record_consent', { p_version: CONSENT_VERSION });
  assert.equal((await accept(novo, code)).status, 'ok', 'depois do aceite, entra');
});

/** Convite criado em nome de um membro. Pela API só o principal convida; aqui simula o que sobrou de quando ele era principal. */
function inviteBy(patientId, memberId) {
  const code = randomCode();
  exec(`insert into private.invites (patient_id, code_hash, created_by) values ('${patientId}', private.hash_code('${code}'), '${memberId}')`);
  return code;
}

test('quem sai, é removido ou apaga a conta leva junto os convites abertos que criou', async () => {
  const t = await setup(['Carla', 'Rui', 'Bia']);
  const [carla, rui, bia] = t.people;
  const outsider = await newUser('Estranho');
  const codes = { carla: inviteBy(t.patientId, carla.memberId), rui: inviteBy(t.patientId, rui.memberId), bia: inviteBy(t.patientId, bia.memberId) };
  const { code: ownerCode } = await invite(t.owner, t.patientId);
  for (const code of Object.values(codes)) assert.equal((await preview(outsider, code)).status, 'ok', 'controle: o convite vale');

  assert.equal((await t.owner.rpc('remove_member', { p_patient: t.patientId, p_member: carla.memberId })).status, 'ok');
  assert.equal((await rui.rpc('leave_patient', { p_patient: t.patientId })).status, 'ok');
  await deleteUser(bia);
  for (const [who, code] of Object.entries(codes)) assert.equal((await preview(outsider, code)).status, 'invalid_code', `convite de ${who}`);
  assert.equal(sql(`select count(*)::int as n from private.invites where patient_id = '${t.patientId}' and revoked_at is not null`)[0].n, 3);
  assert.equal((await accept(outsider, ownerCode)).status, 'ok', 'o convite do principal continua valendo');
});
