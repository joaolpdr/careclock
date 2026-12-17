// Comportamento das doses segundo docs/SERVIDOR.md: identidade, reenvio, conflito, estoque, desfazer e concorrência.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { doseArgs, exec, join, medicationData, newPatient, newUser, pullAll, sql, uuid } from './helpers.mjs';

// O app importa './zone' sem extensão. Com isto, o teste usa o código do próprio app, e não uma cópia dele.
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith('./') && context.parentURL?.includes('/src/domain/') ? `${specifier}.ts` : specifier, context),
});
const { doseKey } = await import('../../src/domain/dose-identity.ts');
const { foldStock } = await import('../../src/domain/stock-ledger.ts');

const INTERVAL = { schedule_kind: 'INTERVAL', interval_hours: 8, schedule_times: null };
const RESOLUTIONS = ['KEEP_FIRST', 'USE_SECOND', 'BOTH'];

const ms = (value) => new Date(value).getTime();
const sameInstant = (actual, expected, what) => assert.equal(ms(actual), ms(expected), `${what}: veio ${actual}, esperado ${expected}`);
/** 'AAAA-MM-DD' de alguns dias atrás (UTC). */
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const fails = (promise, code, what) =>
  assert.rejects(promise, (error) => {
    assert.equal(error.message, code, `${what ?? 'chamada'}: erro inesperado`);
    return true;
  }, `${what ?? 'chamada'}: devia ser recusada com '${code}'`);
const refused = (promise, what) => assert.rejects(promise, undefined, `${what}: devia ser recusado`);
const tally = (results) => results.reduce((all, { status }) => ({ ...all, [status]: (all[status] ?? 0) + 1 }), {});
const times = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));

/** João (principal) e convidados no mesmo paciente, com 10 comprimidos. */
async function team(guests = ['Carla'], options = {}) {
  const owner = await newUser('Joao');
  const p = await newPatient(owner, options);
  const people = [];
  for (const name of guests) {
    const user = await newUser(name);
    user.memberId = await join(owner, p.patientId, user);
    people.push(user);
  }
  owner.memberId = p.memberId;
  return { ...p, owner, people, guest: people[0] };
}

const record = (user, medicationId, over = {}) => user.rpc('record_dose', doseArgs(medicationId, over));
const undo = (user, recordId, movementId = uuid()) =>
  user.rpc('undo_dose', { p_record: recordId, p_movement_id: movementId });
const resolve = (user, conflictId, resolution) => user.rpc('resolve_conflict', { p_conflict: conflictId, p_resolution: resolution });

/** Estado do paciente como um celular novo o receberia, com o estoque somado pelo código do app. */
async function state({ owner, patientId, medicationId }) {
  const all = await pullAll(owner, patientId);
  const movements = all.stock_movements
    .filter((m) => m.medication_id === medicationId)
    .map((m) => ({ kind: m.kind, amount: Number(m.amount), clock: Number(m.clock), uid: m.id }));
  return { ...all, stock: foldStock(movements).quantity };
}

/** A ação não pode mudar nenhuma linha do paciente. */
async function changesNothing(t, what, action) {
  const before = await state(t);
  const result = await action();
  const after = await state(t);
  for (const key of ['dose_records', 'dose_conflicts', 'stock_movements', 'tombstones', 'stock']) {
    assert.deepEqual(after[key], before[key], `${what}: mudou ${key}`);
  }
  return result;
}

async function expectStock(t, expected, what) {
  const s = await state(t);
  assert.equal(s.stock, expected, `${what}: estoque errado`);
  return s;
}

const SKIP = { p_status: 'SKIPPED', p_taken_at: null, p_movement_id: null };

/** Primeiro registro de João e segundo de Carla, feito sem internet. */
async function conflicted(first = {}, second = {}, guests = ['Carla']) {
  const t = await team(guests);
  const firstArgs = doseArgs(t.medicationId, first);
  const secondArgs = doseArgs(t.medicationId, { p_offline: true, ...second });
  const a = await t.owner.rpc('record_dose', firstArgs);
  assert.equal(a.status, 'ok');
  const b = await t.guest.rpc('record_dose', secondArgs);
  assert.equal(b.status, 'conflict', `o segundo registro devia virar conflito: ${JSON.stringify(b)}`);
  assert.equal(b.record_id, a.record_id);
  assert.ok(b.conflict_id);
  return { ...t, firstArgs, secondArgs, recordId: a.record_id, conflictId: b.conflict_id };
}

// ───────────────────────── Identidade ─────────────────────────

test('a identidade calculada pelo servidor é igual à do app em vários fusos', async () => {
  const instants = ['2026-12-10T23:00:00Z', '2026-12-11T02:30:00Z', '2026-12-10T00:00:00Z', '2025-12-31T23:59:00Z', '2026-11-01T05:30:00Z', '2026-07-01T11:05:00Z'];
  for (const timeZone of ['America/Sao_Paulo', 'America/Manaus', 'America/Noronha', 'America/New_York', 'Asia/Kathmandu', 'Pacific/Kiritimati', 'UTC']) {
    for (const medication of [{}, INTERVAL]) {
      const t = await team([], { patient: { time_zone: timeZone }, medication });
      await Promise.all(instants.map((at) => record(t.owner, t.medicationId, { p_scheduled_at: at, p_taken_at: at })));
      const { dose_records } = await state(t);
      assert.equal(dose_records.length, instants.length);
      for (const at of instants) {
        const row = dose_records.find((r) => ms(r.scheduled_at) === ms(at));
        const expected = doseKey({ kind: medication.schedule_kind ?? 'FIXED_TIMES' }, new Date(at), timeZone);
        assert.equal(row?.dose_key, expected, `${timeZone} ${medication.schedule_kind ?? 'FIXED_TIMES'} ${at}`);
      }
    }
  }
});

test('horário fixo: 23:30 em São Paulo pertence ao dia local, e não ao dia UTC', async () => {
  const t = await team([], { medication: { schedule_times: ['23:30'] } });
  const [day, next] = [daysAgo(3), daysAgo(2)];
  const a = await record(t.owner, t.medicationId, { p_scheduled_at: `${next}T02:30:00Z` });
  assert.equal(a.status, 'ok');
  const { dose_records } = await state(t);
  assert.equal(dose_records[0].dose_key, `${day}T23:30`);
  // A dose do dia seguinte é outra.
  assert.equal((await record(t.owner, t.medicationId, { p_scheduled_at: `${daysAgo(1)}T02:30:00Z` })).status, 'ok');
});

test('intervalo: a identidade é o instante em UTC, qualquer que seja o fuso do paciente', async () => {
  const t = await team([], { medication: INTERVAL });
  const day = daysAgo(2);
  await record(t.owner, t.medicationId, { p_scheduled_at: `${day}T23:00:00Z` });
  assert.equal((await state(t)).dose_records[0].dose_key, `${day}T23:00Z`);
  // O mesmo instante, escrito com outro deslocamento, é a mesma dose.
  const same = await record(t.owner, t.medicationId, { p_scheduled_at: `${day}T20:00:00-03:00` });
  assert.equal(same.status, 'already_recorded');
});

test('segundos de diferença no horário previsto não criam outra dose', async () => {
  for (const medication of [{}, INTERVAL]) {
    const t = await team([], { medication });
    const day = daysAgo(2);
    assert.equal((await record(t.owner, t.medicationId, { p_scheduled_at: `${day}T23:00:00Z` })).status, 'ok');
    const again = await record(t.owner, t.medicationId, { p_scheduled_at: `${day}T23:00:41.500Z` });
    assert.equal(again.status, 'already_recorded', JSON.stringify(medication));
  }
});

test('trocar de horário fixo para intervalo (e o contrário) não libera a mesma dose de novo', async () => {
  const fixed = { schedule_kind: 'FIXED_TIMES', schedule_times: ['08:00', '20:00'], interval_hours: null };
  for (const [from, to] of [[fixed, INTERVAL], [INTERVAL, fixed]]) {
    const t = await team([], { medication: from });
    const day = daysAgo(2);
    assert.equal((await record(t.owner, t.medicationId, { p_scheduled_at: `${day}T23:00:00Z` })).status, 'ok');
    await t.owner.rpc('save_medication', { p_patient: t.patientId, p_id: t.medicationId, p_data: to });
    const again = await record(t.owner, t.medicationId, { p_scheduled_at: `${day}T23:00:00Z` });
    assert.equal(again.status, 'already_recorded', `${from.schedule_kind} → ${to.schedule_kind}`);
    await expectStock(t, 9, 'troca de esquema');
  }
});

test('mudar o fuso do paciente não libera de novo a dose das 20:00 já dada', async () => {
  const t = await team();
  const [day, next] = [daysAgo(3), daysAgo(2)];
  assert.equal((await record(t.owner, t.medicationId, { p_scheduled_at: `${day}T23:00:00Z` })).status, 'ok'); // 20:00 em São Paulo
  await t.owner.rpc('update_patient', { p_patient: t.patientId, p_data: { time_zone: 'America/Manaus' } });
  // 20:00 em Manaus: outro instante, mesmo horário de parede.
  assert.equal((await record(t.guest, t.medicationId, { p_scheduled_at: `${next}T00:00:00Z` })).status, 'already_recorded', 'mesmo horário de parede');
  // Celular que ainda não soube da mudança: mesmo instante, outro horário de parede.
  assert.equal((await record(t.guest, t.medicationId, { p_scheduled_at: `${day}T23:00:00Z` })).status, 'already_recorded', 'mesmo instante');
  // A dose do dia seguinte continua livre.
  assert.equal((await record(t.guest, t.medicationId, { p_scheduled_at: `${daysAgo(1)}T00:00:00Z` })).status, 'ok', 'dia seguinte');
  const s = await expectStock(t, 8, 'mudança de fuso');
  assert.deepEqual(s.dose_records.map((r) => r.dose_key).sort(), [`${day}T20:00`, `${next}T20:00`]);
});

test('registro que coincide com duas doses diferentes (uma pela chave, outra pelo instante) não é aceito nem quebra', async () => {
  const t = await team();
  const [day, next] = [daysAgo(3), daysAgo(2)];
  await record(t.owner, t.medicationId, { p_scheduled_at: `${day}T23:00:00Z` }); // chave T20:00
  await record(t.owner, t.medicationId, { p_scheduled_at: `${next}T00:00:00Z` }); // chave T21:00
  await t.owner.rpc('update_patient', { p_patient: t.patientId, p_data: { time_zone: 'America/Manaus' } });
  // 00:00Z em Manaus: chave T20:00 (primeira), instante da segunda.
  assert.equal((await record(t.guest, t.medicationId, { p_scheduled_at: `${next}T00:00:00Z` })).status, 'already_recorded');
  assert.equal((await record(t.guest, t.medicationId, { p_scheduled_at: `${next}T00:00:00Z`, p_offline: true })).status, 'conflict');
  await expectStock(t, 8, 'duas coincidências');
});

test('o mesmo horário em remédios diferentes são doses diferentes', async () => {
  const t = await team();
  const other = uuid();
  await t.owner.rpc('save_medication', { p_patient: t.patientId, p_id: other, p_data: medicationData({ name: 'Metformina' }) });
  assert.equal((await record(t.owner, t.medicationId)).status, 'ok');
  assert.equal((await record(t.guest, other)).status, 'ok');
});

// ───────────────────────── Registro e reenvio ─────────────────────────

test('registro aceito guarda os dados, define o autor e desconta o estoque uma vez', async () => {
  const t = await team();
  const day = daysAgo(2);
  const args = doseArgs(t.medicationId, { p_amount: 1.5, p_taken_at: `${day}T23:07:00Z`, p_recorded_at: `${day}T23:08:00Z`, p_note: 'Tomou com água às 20h — sem queixas' });
  const result = await t.guest.rpc('record_dose', args);
  assert.equal(result.status, 'ok');
  const s = await expectStock(t, 8.5, 'dose registrada');
  assert.equal(s.dose_records.length, 1);
  const [row] = s.dose_records;
  assert.equal(row.id, result.record_id);
  assert.equal(row.status, 'TAKEN');
  assert.equal(Number(row.amount), 1.5);
  assert.equal(row.note, args.p_note);
  assert.equal(row.recorded_by, t.guest.memberId);
  sameInstant(row.taken_at, args.p_taken_at, 'taken_at');
  sameInstant(row.recorded_at, args.p_recorded_at, 'recorded_at');
  const moves = s.stock_movements.filter((m) => m.kind === 'DOSE');
  assert.equal(moves.length, 1);
  assert.equal(moves[0].id, args.p_movement_id);
  assert.equal(Number(moves[0].amount), -1.5);
  assert.equal(moves[0].created_by, t.guest.memberId);
});

test('dose tomada sem movimento (histórico antigo) não mexe no estoque', async () => {
  const t = await team();
  assert.equal((await record(t.owner, t.medicationId, { p_movement_id: null })).status, 'ok');
  const s = await expectStock(t, 10, 'sem movimento');
  assert.equal(s.stock_movements.filter((m) => m.kind === 'DOSE').length, 0);
});

test('dose pulada ignora horário de tomada e movimento de estoque', async () => {
  const t = await team();
  const result = await record(t.owner, t.medicationId, { p_status: 'SKIPPED' }); // com p_taken_at e p_movement_id preenchidos
  assert.equal(result.status, 'ok');
  const s = await expectStock(t, 10, 'dose pulada');
  assert.equal(s.dose_records[0].status, 'SKIPPED');
  assert.equal(s.dose_records[0].taken_at, null);
  assert.equal(s.stock_movements.filter((m) => m.kind === 'DOSE').length, 0);
});

test('reenviar um registro aceito devolve o mesmo resultado e não desconta de novo', async () => {
  const t = await team();
  const args = doseArgs(t.medicationId);
  const first = await t.guest.rpc('record_dose', args);
  for (const over of [{}, { p_offline: true }, { p_movement_id: uuid() }]) {
    const again = await changesNothing(t, `reenvio ${JSON.stringify(over)}`, () => t.guest.rpc('record_dose', { ...args, ...over }));
    assert.deepEqual(again, first);
  }
});

test('reenviar um registro recusado (already_recorded) continua sem gravar nada', async () => {
  const t = await team();
  await record(t.owner, t.medicationId);
  const args = doseArgs(t.medicationId);
  await changesNothing(t, 'already_recorded', async () => {
    const first = await t.guest.rpc('record_dose', args);
    assert.equal(first.status, 'already_recorded');
    assert.deepEqual(await t.guest.rpc('record_dose', args), first);
  });
});

test('already_recorded diz quem registrou, o que e quando', async () => {
  const t = await team(['Carla', 'Rita']);
  const day = daysAgo(2);
  const a = await record(t.guest, t.medicationId, { p_taken_at: `${day}T23:03:00Z`, p_recorded_at: `${day}T23:04:00Z` });
  for (const user of [t.owner, t.people[1], t.guest]) {
    const b = await record(user, t.medicationId);
    assert.equal(b.status, 'already_recorded');
    assert.equal(b.record_id, a.record_id);
    assert.equal(b.recorded_by, t.guest.memberId);
    assert.equal(b.recorded_by_name, 'Carla');
    assert.equal(b.record_status, 'TAKEN');
    sameInstant(b.taken_at, `${day}T23:03:00Z`, 'taken_at');
    sameInstant(b.recorded_at, `${day}T23:04:00Z`, 'recorded_at');
  }
  // O nome continua aparecendo depois que a pessoa sai.
  await t.guest.rpc('leave_patient', { p_patient: t.patientId });
  assert.equal((await record(t.owner, t.medicationId)).recorded_by_name, 'Carla');
  await expectStock(t, 9, 'already_recorded');
});

test('com internet, TAKEN e SKIPPED sobre registro existente nunca gravam nada', async () => {
  for (const first of [{}, SKIP]) {
    for (const second of [{}, SKIP]) {
      const t = await team();
      await record(t.owner, t.medicationId, first);
      const b = await changesNothing(t, 'segundo registro', () => record(t.guest, t.medicationId, second));
      assert.equal(b.status, 'already_recorded');
      assert.equal(b.record_status, first.p_status ?? 'TAKEN');
      if (first === SKIP) assert.equal(b.taken_at, null);
    }
  }
});

test('depois de already_recorded, confirmar com p_offline verdadeiro guarda a segunda dose como conflito', async () => {
  const t = await team();
  await record(t.owner, t.medicationId);
  const args = doseArgs(t.medicationId);
  assert.equal((await t.guest.rpc('record_dose', args)).status, 'already_recorded');
  assert.equal((await t.guest.rpc('record_dose', { ...args, p_offline: true })).status, 'conflict');
});

// ───────────────────────── Conflito ─────────────────────────

test('conflito sem internet em todas as combinações de tomada e pulada', async () => {
  for (const first of ['TAKEN', 'SKIPPED']) {
    for (const second of ['TAKEN', 'SKIPPED']) {
      const t = await team();
      const what = `${first} e ${second}`;
      await record(t.owner, t.medicationId, first === 'SKIPPED' ? SKIP : {});
      const result = await record(t.guest, t.medicationId, { ...(second === 'SKIPPED' ? SKIP : {}), p_offline: true });
      const s = await expectStock(t, first === 'TAKEN' ? 9 : 10, `${what}, sem decisão`);
      assert.equal(s.dose_records.length, 1, what);
      if (first === 'SKIPPED' && second === 'SKIPPED') {
        assert.equal(result.status, 'already_recorded', what);
        assert.equal(s.dose_conflicts.length, 0, what);
      } else {
        assert.equal(result.status, 'conflict', what);
        assert.equal(s.dose_conflicts.length, 1, what);
        const [c] = s.dose_conflicts;
        assert.equal(c.id, result.conflict_id);
        assert.equal(c.dose_record_id, result.record_id);
        assert.equal(c.status, second);
        assert.equal(c.recorded_by, t.guest.memberId);
        assert.equal(c.resolution, null);
        assert.equal(c.resolved_by, null);
      }
    }
  }
});

test('reenviar um conflito não cria outro, nem antes nem depois da decisão', async () => {
  const t = await conflicted();
  const resend = () => t.guest.rpc('record_dose', t.secondArgs);
  const again = await changesNothing(t, 'reenvio antes da decisão', resend);
  assert.deepEqual(again, { status: 'conflict', conflict_id: t.conflictId, record_id: t.recordId });
  await resolve(t.owner, t.conflictId, 'BOTH');
  await changesNothing(t, 'reenvio depois de BOTH', resend);
  await changesNothing(t, 'reenvio do primeiro depois de BOTH', () => t.owner.rpc('record_dose', t.firstArgs));
});

test('reenvios depois de USE_SECOND não trazem o primeiro registro de volta', async () => {
  const t = await conflicted({ p_amount: 1 }, { p_amount: 2 });
  await resolve(t.owner, t.conflictId, 'USE_SECOND');
  await changesNothing(t, 'reenvio do primeiro', () => t.owner.rpc('record_dose', t.firstArgs));
  await changesNothing(t, 'reenvio do segundo', () => t.guest.rpc('record_dose', t.secondArgs));
});

// [caso, primeiro, segundo, estoque sem decisão, KEEP_FIRST, USE_SECOND, BOTH (null = inválido), BOTH depois de desfazer uma vez]
const CASES = [
  ['quantidades iguais', {}, {}, 9, 9, 9, 8, 9],
  ['segunda maior', { p_amount: 1 }, { p_amount: 2.5 }, 9, 9, 7.5, 6.5, 7.5],
  ['segunda menor', { p_amount: 3 }, { p_amount: 0.5 }, 7, 7, 9.5, 6.5, 9.5],
  ['primeira sem movimento', { p_amount: 1, p_movement_id: null }, { p_amount: 2 }, 10, 10, 8, 8, 8],
  ['segunda sem movimento', { p_amount: 1 }, { p_amount: 2, p_movement_id: null }, 9, 9, 10, 9, 10],
  ['as duas sem movimento', { p_movement_id: null }, { p_movement_id: null }, 10, 10, 10, 10, 10],
  ['pulada contra tomada', SKIP, { p_amount: 2 }, 10, 10, 8, null],
  ['tomada contra pulada', { p_amount: 2 }, SKIP, 8, 8, 10, null],
];
for (const [label, first, second, open, keep, use, both, afterUndo] of CASES) {
  for (const [resolution, expected] of [['KEEP_FIRST', keep], ['USE_SECOND', use], ['BOTH', both]]) {
    test(`resolver com ${resolution}: ${label}`, async () => {
      const t = await conflicted(first, second);
      await expectStock(t, open, 'conflito sem decisão');
      if (expected === null) {
        await changesNothing(t, 'BOTH com dose pulada', () => fails(resolve(t.owner, t.conflictId, 'BOTH'), 'invalid', 'BOTH com dose pulada'));
        return;
      }
      const resolver = resolution === 'KEEP_FIRST' ? t.guest : t.owner;
      assert.deepEqual(await resolve(resolver, t.conflictId, resolution), { status: 'ok', resolution });
      const s = await expectStock(t, expected, `depois de ${resolution}`);

      const [c] = s.dose_conflicts;
      assert.equal(c.resolution, resolution);
      assert.equal(c.resolved_by, resolver.memberId);
      assert.ok(c.resolved_at);
      assert.equal(s.dose_records.length, 1);
      const [row] = s.dose_records;
      const [args, author] = resolution === 'USE_SECOND' ? [t.secondArgs, t.guest] : [t.firstArgs, t.owner];
      assert.equal(row.id, t.recordId, 'o registro mantém o id');
      assert.equal(row.status, args.p_status);
      assert.equal(Number(row.amount), args.p_amount);
      assert.equal(row.recorded_by, author.memberId, 'autor do registro que vale');
      if (args.p_taken_at) sameInstant(row.taken_at, args.p_taken_at, 'taken_at');
      else assert.equal(row.taken_at, null);

      // Decidir de novo não muda nada, nem com outra resposta.
      for (const other of RESOLUTIONS) {
        if (other === 'BOTH' && both === null) continue;
        const again = await changesNothing(t, `decidir de novo com ${other}`, () => resolve(t.guest, t.conflictId, other));
        assert.equal(again.resolution, resolution);
        if (other !== resolution) assert.equal(again.status, 'already_resolved');
      }

      // Desfazer tudo devolve exatamente o que saiu.
      assert.equal((await undo(t.owner, t.recordId)).status, 'ok');
      if (resolution === 'BOTH') {
        const half = await expectStock(t, afterUndo, 'BOTH desfeito uma vez');
        assert.equal(half.dose_records.length, 1, 'a segunda dose continua registrada');
        assert.equal((await undo(t.owner, t.recordId)).status, 'ok');
      }
      assert.equal((await expectStock(t, 10, 'tudo desfeito')).dose_records.length, 0);
    });
  }
}

test('resolução desconhecida é inválida e conflito inexistente não é encontrado', async () => {
  const t = await conflicted();
  await fails(resolve(t.owner, t.conflictId, 'TALVEZ'), 'invalid');
  await fails(resolve(t.owner, t.conflictId, null), 'invalid');
  await fails(resolve(t.owner, uuid(), 'BOTH'), 'not_found');
});

async function threeRecords() {
  const t = await conflicted({ p_amount: 1 }, { p_amount: 2 }, ['Carla', 'Rita']);
  const third = await record(t.people[1], t.medicationId, { p_amount: 4, p_offline: true });
  assert.equal(third.status, 'conflict');
  assert.notEqual(third.conflict_id, t.conflictId);
  return { ...t, thirdId: third.conflict_id };
}

test('três registros da mesma dose: o estoque acompanha cada par de decisões', async () => {
  // A = 1, B = 2, C = 4 comprimidos.
  const expected = {
    'KEEP_FIRST,KEEP_FIRST': 9,
    'USE_SECOND,KEEP_FIRST': 8,
    'KEEP_FIRST,USE_SECOND': 6,
    'USE_SECOND,USE_SECOND': 6,
    'BOTH,KEEP_FIRST': 7,
    'USE_SECOND,BOTH': 4,
    'BOTH,BOTH': 3,
  };
  for (const [pair, stock] of Object.entries(expected)) {
    const t = await threeRecords();
    await expectStock(t, 9, 'três registros sem decisão');
    const [b, c] = pair.split(',');
    await resolve(t.owner, t.conflictId, b);
    await resolve(t.guest, t.thirdId, c);
    const s = await expectStock(t, stock, pair);
    assert.equal(s.dose_records.length, 1, pair);
    assert.equal(s.dose_conflicts.length, 2, pair);
  }
});

test('três doses reais da mesma hora: desfazer uma a uma devolve cada quantidade', async () => {
  const t = await threeRecords();
  await resolve(t.owner, t.conflictId, 'BOTH');
  assert.equal((await undo(t.owner, t.recordId)).status, 'conflict_open', 'ainda falta decidir o terceiro');
  await resolve(t.owner, t.thirdId, 'BOTH');
  await expectStock(t, 3, 'três doses');
  assert.equal((await undo(t.owner, t.recordId)).status, 'ok');
  const s = await expectStock(t, 4, 'primeira desfeita');
  const first = Number(s.dose_records[0].amount);
  assert.ok([2, 4].includes(first), `uma das outras assume o lugar (veio ${first})`);
  assert.equal((await undo(t.owner, t.recordId)).status, 'ok');
  await expectStock(t, 4 + first, 'segunda desfeita');
  assert.equal((await undo(t.owner, t.recordId)).status, 'ok');
  assert.equal((await expectStock(t, 10, 'todas desfeitas')).dose_records.length, 0);
});

// ───────────────────────── Desfazer ─────────────────────────

test('o autor desfaz a própria dose; outro convidado não; o principal desfaz qualquer uma', async () => {
  const t = await team(['Carla', 'Rita']);
  const a = await record(t.guest, t.medicationId);
  await changesNothing(t, 'convidado que não é o autor', () => fails(undo(t.people[1], a.record_id), 'forbidden'));
  assert.equal((await undo(t.guest, a.record_id)).status, 'ok');
  let s = await expectStock(t, 10, 'desfeita pelo autor');
  assert.equal(s.dose_records.length, 0);
  assert.ok(s.tombstones.some((x) => x.id === a.record_id && x.kind === 'dose_record' && x.deleted_by === t.guest.memberId));
  const b = await record(t.guest, t.medicationId);
  assert.equal((await undo(t.owner, b.record_id)).status, 'ok');
  s = await expectStock(t, 10, 'desfeita pelo principal');
  assert.equal(s.dose_records.length, 0);
});

test('desfazer duas vezes dá ok e só devolve uma vez ao estoque', async () => {
  const t = await team();
  const { record_id } = await record(t.guest, t.medicationId, { p_amount: 2 });
  const movement = uuid();
  assert.deepEqual(await undo(t.guest, record_id, movement), { status: 'ok' });
  for (const [user, id] of [[t.guest, movement], [t.guest, uuid()], [t.owner, uuid()]]) {
    const again = await changesNothing(t, 'desfazer repetido', () => undo(user, record_id, id));
    assert.equal(again.status, 'ok');
  }
  await expectStock(t, 10, 'desfeita uma vez');
});

test('desfazer dose pulada ou sem movimento não devolve nada ao estoque', async () => {
  for (const over of [SKIP, { p_movement_id: null }]) {
    const t = await team();
    const { record_id } = await record(t.owner, t.medicationId, over);
    assert.equal((await undo(t.owner, record_id)).status, 'ok');
    await expectStock(t, 10, JSON.stringify(over));
  }
});

test('com conflito aberto não dá para desfazer; depois de KEEP_FIRST dá', async () => {
  const t = await conflicted({ p_amount: 1 }, { p_amount: 2 });
  const result = await changesNothing(t, 'conflito aberto', () => undo(t.owner, t.recordId));
  assert.equal(result.status, 'conflict_open');
  await resolve(t.owner, t.conflictId, 'KEEP_FIRST');
  assert.equal((await undo(t.owner, t.recordId)).status, 'ok');
  const s = await expectStock(t, 10, 'desfeita depois de KEEP_FIRST');
  assert.equal(s.dose_records.length, 0, 'o registro descartado não pode assumir o lugar');
});

test('desfazer depois de BOTH mantém a segunda dose no mesmo registro', async () => {
  const t = await conflicted({ p_amount: 1 }, { p_amount: 2, p_note: 'segunda' });
  await resolve(t.owner, t.conflictId, 'BOTH');
  assert.equal((await undo(t.owner, t.recordId)).status, 'ok');
  const s = await expectStock(t, 8, 'só a primeira volta');
  assert.equal(s.dose_records.length, 1);
  const [row] = s.dose_records;
  assert.equal(row.id, t.recordId);
  assert.equal(Number(row.amount), 2);
  assert.equal(row.note, 'segunda');
  assert.equal(row.recorded_by, t.guest.memberId);
  assert.ok(!s.tombstones.some((x) => x.id === t.recordId), 'registro vivo não pode ter marca de exclusão');
  // Agora a dose é da Carla: ela mesma pode desfazer.
  assert.equal((await undo(t.guest, t.recordId)).status, 'ok');
  assert.equal((await expectStock(t, 10, 'as duas desfeitas')).dose_records.length, 0);
});

test('reenviar o mesmo desfazer depois de BOTH não apaga a segunda dose', async () => {
  // A resposta se perdeu e o celular repete a chamada. Se o servidor a tratar como nova, uma dose real some.
  for (const first of [{ p_amount: 1 }, { p_amount: 1, p_movement_id: null }]) {
    const t = await conflicted(first, { p_amount: 2 });
    await resolve(t.owner, t.conflictId, 'BOTH');
    const movement = uuid();
    await undo(t.owner, t.recordId, movement);
    const again = await changesNothing(t, `reenvio (primeira ${JSON.stringify(first)})`, () => undo(t.owner, t.recordId, movement));
    assert.equal(again.status, 'ok');
  }
});

test('o autor convidado pode reenviar o desfazer mesmo depois que a segunda dose, de outra pessoa, assumiu o lugar', async () => {
  const t = await team(['Carla', 'Rita']);
  const a = await record(t.guest, t.medicationId, { p_amount: 1 });
  const b = await record(t.people[1], t.medicationId, { p_amount: 2, p_offline: true });
  await resolve(t.owner, b.conflict_id, 'BOTH');
  const movement = uuid();
  assert.equal((await undo(t.guest, a.record_id, movement)).status, 'ok');
  const again = await changesNothing(t, 'reenvio', () => undo(t.guest, a.record_id, movement));
  assert.equal(again.status, 'ok');
  await fails(undo(t.guest, a.record_id), 'forbidden', 'desfazer a dose da Rita');
});

test('depois de BOTH e desfazer, os reenvios dos registros originais não recriam nada', async () => {
  const t = await conflicted({ p_amount: 1 }, { p_amount: 2 });
  await resolve(t.owner, t.conflictId, 'BOTH');
  await undo(t.owner, t.recordId);
  await changesNothing(t, 'reenvio do primeiro', () => t.owner.rpc('record_dose', t.firstArgs));
  await changesNothing(t, 'reenvio do primeiro, sem internet', () => t.owner.rpc('record_dose', { ...t.firstArgs, p_offline: true }));
  await changesNothing(t, 'reenvio do segundo', () => t.guest.rpc('record_dose', t.secondArgs));
  await undo(t.owner, t.recordId);
  await changesNothing(t, 'reenvio do primeiro, tudo desfeito', () => t.owner.rpc('record_dose', t.firstArgs));
  await changesNothing(t, 'reenvio do segundo, tudo desfeito', () => t.guest.rpc('record_dose', t.secondArgs));
});

test('depois de USE_SECOND só o principal desfaz, e volta a quantidade do segundo', async () => {
  const t = await conflicted({ p_amount: 1 }, { p_amount: 3 });
  await resolve(t.owner, t.conflictId, 'USE_SECOND');
  await expectStock(t, 7, 'vale o segundo');
  await changesNothing(t, 'convidado depois de USE_SECOND', () => fails(undo(t.guest, t.recordId), 'forbidden', 'convidado desfaz'));
  assert.equal((await undo(t.owner, t.recordId)).status, 'ok');
  assert.equal((await expectStock(t, 10, 'desfeita')).dose_records.length, 0);
});

test('desfazer e registrar de novo funciona, e reenvios antigos não atrapalham', async () => {
  const t = await team();
  const old = doseArgs(t.medicationId, { p_amount: 2 });
  const a = await t.guest.rpc('record_dose', old);
  const movement = uuid();
  await undo(t.guest, a.record_id, movement);
  const gone = await changesNothing(t, 'reenvio do registro desfeito', () => t.guest.rpc('record_dose', old));
  assert.equal(gone.status, 'deleted');
  const b = await record(t.owner, t.medicationId, { p_amount: 1 });
  assert.equal(b.status, 'ok');
  assert.notEqual(b.record_id, a.record_id);
  await expectStock(t, 9, 'registrada de novo');
  assert.equal((await changesNothing(t, 'desfazer antigo reenviado', () => undo(t.guest, a.record_id, movement))).status, 'ok');
  for (const p_offline of [false, true]) {
    const late = await changesNothing(t, 'registro antigo reenviado', () => t.guest.rpc('record_dose', { ...old, p_offline }));
    assert.equal(late.status, 'deleted');
  }
});

test('desfazer registro que nunca existiu não é encontrado', async () => {
  const t = await team();
  await fails(undo(t.owner, uuid()), 'not_found');
});

test('registrar dose de remédio excluído devolve deleted e não grava nada', async () => {
  const t = await team();
  const args = doseArgs(t.medicationId);
  await t.owner.rpc('record_dose', args);
  await t.owner.rpc('delete_medication', { p_id: t.medicationId });
  await changesNothing(t, 'remédio excluído', async () => {
    assert.equal((await t.owner.rpc('record_dose', args)).status, 'deleted', 'reenvio');
    for (const p_offline of [false, true]) assert.equal((await record(t.guest, t.medicationId, { p_offline })).status, 'deleted');
  });
  await fails(record(t.owner, uuid()), 'not_found', 'remédio que nunca existiu');
});

// ───────────────────────── Valores inválidos ─────────────────────────

test('horário previsto: até 2 dias no futuro; passado distante é aceito', async () => {
  const t = await team();
  const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const now = new Date().toISOString();
  assert.equal((await record(t.owner, t.medicationId, { p_scheduled_at: at(47), p_taken_at: now })).status, 'ok');
  await fails(record(t.owner, t.medicationId, { p_scheduled_at: at(49), p_taken_at: now }), 'invalid', '49 h no futuro');
  assert.equal((await record(t.owner, t.medicationId, { p_scheduled_at: '2024-02-29T23:00:00Z', p_movement_id: null })).status, 'ok');
});

test('valores inválidos são recusados e não deixam rastro', async () => {
  const t = await team();
  const invalid = {
    'quantidade negativa': { p_amount: -1 },
    'quantidade NaN': { p_amount: 'NaN' },
    'quantidade infinita': { p_amount: 'Infinity' },
    'quantidade infinita negativa': { p_amount: '-Infinity' },
    'quantidade nula em dose tomada': { p_amount: null },
    'quantidade absurda': { p_amount: 1e30 },
    'pulada com quantidade NaN': { ...SKIP, p_amount: 'NaN' },
    'situação desconhecida': { p_status: 'taken' },
    'situação nula': { p_status: null },
    'tomada sem horário': { p_taken_at: null },
    'observação enorme': { p_note: 'x'.repeat(200_000) },
    'horário previsto nulo': { p_scheduled_at: null },
    'horário previsto infinito': { p_scheduled_at: 'infinity' },
    'horário previsto infinito no passado': { p_scheduled_at: '-infinity' },
    'horário de tomada infinito': { p_taken_at: 'infinity' },
    'horário de registro infinito no passado': { p_recorded_at: '-infinity' },
  };
  await changesNothing(t, 'valores inválidos', async () => {
    for (const p_offline of [false, true]) {
      for (const [what, over] of Object.entries(invalid)) await fails(record(t.owner, t.medicationId, { ...over, p_offline }), 'invalid', what);
    }
    await refused(record(t.owner, t.medicationId, { p_id: null }), 'id nulo');
    await refused(record(t.owner, t.medicationId, { p_id: 'abc' }), 'id que não é uuid');
    await refused(record(t.owner, t.medicationId, { p_scheduled_at: 'amanhã' }), 'data que não é data');
  });
});

test('horário de registro no futuro nunca é guardado como veio', async () => {
  const t = await team();
  for (const [i, p_recorded_at] of ['infinity', '2999-01-01T00:00:00Z'].entries()) {
    await record(t.owner, t.medicationId, { p_scheduled_at: `${daysAgo(3 + i)}T23:00:00Z`, p_recorded_at }).catch((error) => assert.equal(error.message, 'invalid'));
  }
  for (const row of (await state(t)).dose_records) assert.ok(ms(row.recorded_at) < Date.now() + 300_000, `gravou ${row.recorded_at}`);
});

test('valores inválidos também são recusados quando a dose já tem registro', async () => {
  // Senão um conflito com NaN estragaria o estoque na hora da decisão.
  const t = await team();
  await record(t.owner, t.medicationId);
  await changesNothing(t, 'conflito inválido', async () => {
    for (const over of [{ p_amount: 'NaN' }, { p_amount: -5 }, { p_taken_at: null }, { p_note: 'x'.repeat(200_000) }]) {
      await fails(record(t.guest, t.medicationId, { ...over, p_offline: true }), 'invalid', Object.keys(over)[0]);
    }
  });
});

test('um p_movement_id repetido nunca faz uma dose aceita ficar sem desconto', async () => {
  const t = await team();
  const p_movement_id = uuid();
  await record(t.owner, t.medicationId, { p_movement_id });
  const other = await record(t.owner, t.medicationId, { p_movement_id, p_scheduled_at: `${daysAgo(3)}T23:00:00Z` }).catch((error) => ({ status: error.message }));
  await expectStock(t, other.status === 'ok' ? 8 : 9, `movimento repetido (${other.status})`);
});

test('um p_movement_id repetido nunca faz o desfazer perder a devolução', async () => {
  const t = await team();
  const p_movement_id = uuid();
  const { record_id } = await record(t.owner, t.medicationId, { p_movement_id });
  const result = await undo(t.owner, record_id, p_movement_id).catch((error) => ({ status: error.message }));
  await expectStock(t, result.status === 'ok' ? 10 : 9, `movimento repetido (${result.status})`);
});

test('desfazer sem p_movement_id é inválido e não mexe em nada', async () => {
  const t = await team();
  const { record_id } = await record(t.owner, t.medicationId);
  await changesNothing(t, 'sem p_movement_id', () => fails(undo(t.owner, record_id, null), 'invalid'));
});

// ───────────────────────── Concorrência ─────────────────────────

const CROWD = ['Carla', 'Rita', 'Pedro', 'Ana'];

test('20 registros simultâneos de 5 pessoas para a mesma dose: um ok e um só desconto', async () => {
  const t = await team(CROWD);
  const everyone = [t.owner, ...t.people];
  for (let round = 1; round <= 5; round++) {
    const at = `${daysAgo(round + 1)}T23:00:00Z`;
    const results = await times(20, (i) => record(everyone[i % 5], t.medicationId, { p_scheduled_at: at }));
    assert.deepEqual(tally(results), { ok: 1, already_recorded: 19 }, `rodada ${round}`);
    const { record_id } = results.find((r) => r.status === 'ok');
    assert.ok(results.every((r) => r.record_id === record_id), 'todos apontam para o registro aceito');
    const s = await expectStock(t, 10 - round, `rodada ${round}`);
    assert.equal(s.dose_records.length, round);
  }
});

test('20 registros simultâneos sem internet: um ok, 19 conflitos e um só desconto', async () => {
  const t = await team(CROWD);
  const everyone = [t.owner, ...t.people];
  const results = await times(20, (i) => record(everyone[i % 5], t.medicationId, { p_offline: true }));
  assert.deepEqual(tally(results), { ok: 1, conflict: 19 });
  const s = await expectStock(t, 9, 'conflitos simultâneos');
  assert.equal(s.dose_records.length, 1);
  assert.equal(new Set(s.dose_conflicts.map((c) => c.id)).size, 19);
});

test('mesma dose em instantes diferentes, ao mesmo tempo (fuso mudou): só uma é aceita', async () => {
  // Aqui a chave e o instante batem com linhas diferentes: cada índice único pega metade dos casos.
  const t = await team(CROWD);
  const day = daysAgo(3);
  await t.owner.rpc('update_patient', { p_patient: t.patientId, p_data: { time_zone: 'America/Manaus' } });
  const results = await times(20, (i) => record([t.owner, ...t.people][i % 5], t.medicationId, { p_scheduled_at: `${day}T23:00:${String(i).padStart(2, '0')}Z` }));
  assert.deepEqual(tally(results), { ok: 1, already_recorded: 19 });
  await expectStock(t, 9, 'instantes diferentes');
});

test('a mesma chamada 10 vezes em paralelo: mesmo resultado em todas e um só desconto', async () => {
  const t = await team();
  const args = doseArgs(t.medicationId);
  const results = await times(10, () => t.guest.rpc('record_dose', args));
  for (const r of results) assert.deepEqual(r, results[0]);
  assert.equal(results[0].status, 'ok');
  const s = await expectStock(t, 9, 'mesma chamada');
  assert.equal(s.dose_records.length, 1);
  assert.equal(s.dose_conflicts.length, 0);

  const second = doseArgs(t.medicationId, { p_offline: true });
  const conflicts = await times(10, () => t.owner.rpc('record_dose', second));
  for (const r of conflicts) assert.deepEqual(r, conflicts[0]);
  assert.equal(conflicts[0].status, 'conflict');
  assert.equal((await expectStock(t, 9, 'mesmo conflito')).dose_conflicts.length, 1);
});

test('resolver o mesmo conflito ao mesmo tempo, com respostas diferentes: uma só vale', async () => {
  for (let round = 0; round < 5; round++) {
    const t = await conflicted({ p_amount: 1 }, { p_amount: 2 }, CROWD);
    const everyone = [t.owner, ...t.people];
    const results = await times(15, async (i) => ({ asked: RESOLUTIONS[(i + round) % 3], ...(await resolve(everyone[i % 5], t.conflictId, RESOLUTIONS[(i + round) % 3])) }));
    const winners = new Set(results.map((r) => r.resolution));
    assert.equal(winners.size, 1, 'todos recebem a mesma decisão');
    const [winner] = winners;
    assert.ok(results.some((r) => r.status === 'ok'));
    for (const r of results) if (r.asked !== winner) assert.equal(r.status, 'already_resolved');
    const s = await expectStock(t, { KEEP_FIRST: 9, USE_SECOND: 8, BOTH: 7 }[winner], `venceu ${winner}`);
    assert.equal(s.dose_conflicts[0].resolution, winner);
  }
});

test('resolver dois conflitos da mesma dose ao mesmo tempo não perde nenhum desconto', async () => {
  for (let round = 0; round < 3; round++) {
    const t = await threeRecords();
    await Promise.all([resolve(t.owner, t.conflictId, 'BOTH'), resolve(t.guest, t.thirdId, 'BOTH')]);
    await expectStock(t, 3, 'as três doses descontadas');
  }
});

test('desfazer a mesma dose ao mesmo tempo devolve uma só vez', async () => {
  const t = await team();
  for (let round = 1; round <= 3; round++) {
    const { record_id } = await record(t.guest, t.medicationId, { p_amount: 2 });
    const results = await times(10, (i) => undo(i % 2 ? t.guest : t.owner, record_id));
    assert.deepEqual(tally(results), { ok: 10 });
    assert.equal((await expectStock(t, 10, `rodada ${round}`)).dose_records.length, 0);
  }
});

test('o mesmo desfazer 10 vezes em paralelo depois de BOTH só desfaz a primeira dose', async () => {
  const t = await conflicted({ p_amount: 1 }, { p_amount: 2 });
  await resolve(t.owner, t.conflictId, 'BOTH');
  const movement = uuid();
  const results = await times(10, () => undo(t.owner, t.recordId, movement));
  assert.deepEqual(tally(results), { ok: 10 });
  assert.equal((await expectStock(t, 8, 'segunda dose preservada')).dose_records.length, 1);
});

test('desfazer e resolver ao mesmo tempo terminam num estado coerente', async () => {
  for (let round = 0; round < 5; round++) {
    const t = await conflicted({ p_amount: 1 }, { p_amount: 2 });
    const [undone, resolved] = await Promise.all([undo(t.owner, t.recordId), resolve(t.guest, t.conflictId, 'BOTH')]);
    assert.equal(resolved.status, 'ok');
    const s = await state(t);
    if (undone.status === 'conflict_open') assert.equal(s.stock, 7, 'as duas valem');
    else {
      assert.equal(undone.status, 'ok');
      assert.equal(s.stock, 8, 'só a segunda vale');
    }
    assert.equal(s.dose_records.length, 1);
  }
});

test('desfazer enquanto outros registram a mesma dose: estoque igual ao que ficou registrado', async () => {
  const t = await team(CROWD);
  for (let round = 0; round < 5; round++) {
    const p_scheduled_at = `${daysAgo(2 + round)}T23:00:00Z`;
    const { record_id } = await record(t.owner, t.medicationId, { p_scheduled_at });
    const [undone, ...others] = await Promise.all([undo(t.owner, record_id), ...t.people.map((user) => record(user, t.medicationId, { p_scheduled_at }))]);
    assert.equal(undone.status, 'ok');
    assert.ok(others.filter((r) => r.status === 'ok').length <= 1, 'no máximo um novo registro');
    assert.ok(others.every((r) => ['ok', 'already_recorded'].includes(r.status)));
    const s = await state(t);
    assert.equal(s.stock, 10 - s.dose_records.length, `rodada ${round}`);
  }
});

test('doses diferentes registradas ao mesmo tempo descontam todas', async () => {
  const t = await team(CROWD, { stock: 100 });
  const everyone = [t.owner, ...t.people];
  const results = await times(30, (i) => record(everyone[i % 5], t.medicationId, { p_scheduled_at: `${daysAgo(2 + i)}T23:00:00Z` }));
  assert.deepEqual(tally(results), { ok: 30 });
  assert.equal((await expectStock(t, 70, '30 doses')).dose_records.length, 30);
  const [{ n }] = sql(`select count(*)::int n from public.stock_movements where patient_id = '${t.patientId}' and kind = 'DOSE'`);
  assert.equal(n, 30);
});

/** Contagem feita num momento escolhido, em minutos a partir de agora. */
const countAt = (t, amount, minutes) =>
  t.owner.rpc('add_stock_movement', { p_id: uuid(), p_medication: t.medicationId, p_kind: 'COUNT', p_amount: amount, p_clock: Date.now() + minutes * 60_000 });
const clockAt = (minutes) => ({ p_clock: Date.now() + minutes * 60_000 });

test('com internet, relógio atrasado do aparelho não faz a dose deixar de descontar', async () => {
  const t = await team();
  await record(t.guest, t.medicationId, clockAt(-24 * 60));
  await expectStock(t, 9, 'dose com relógio um dia atrasado');
});

test('contagem com relógio pouco adiantado não engole a dose seguinte', async () => {
  const t = await team();
  await countAt(t, 10, 4);
  await record(t.guest, t.medicationId);
  await expectStock(t, 9, 'dose depois da contagem adiantada');
});

test('estoque zerado: registrar e desfazer não cria comprimido', async () => {
  const t = await team(['Carla'], { stock: 0 });
  const { record_id } = await record(t.guest, t.medicationId);
  await undo(t.guest, record_id);
  await expectStock(t, 0, 'depois de desfazer');
});

test('contagem feita depois das duas doses continua valendo, qualquer que seja a decisão', async () => {
  for (const resolution of RESOLUTIONS) {
    const t = await team(['Carla'], { stock: null });
    await countAt(t, 10, -60);
    const first = await record(t.owner, t.medicationId, { p_offline: true, ...clockAt(-50) });
    const { conflict_id } = await record(t.guest, t.medicationId, { p_offline: true, p_amount: 2, ...clockAt(-40) });
    await countAt(t, 7, -30);
    await resolve(t.guest, conflict_id, resolution);
    await expectStock(t, 7, resolution);
    await undo(t.owner, first.record_id);
    await expectStock(t, 7, `${resolution} e desfazer`);
  }
});

test('contagem feita entre as duas doses: cada correção entra no seu momento', async () => {
  for (const [resolution, expected] of [['KEEP_FIRST', 9], ['USE_SECOND', 7], ['BOTH', 7]]) {
    const t = await team(['Carla'], { stock: null });
    await countAt(t, 10, -60);
    await record(t.owner, t.medicationId, { p_offline: true, ...clockAt(-50) });
    await countAt(t, 9, -45);
    const { conflict_id } = await record(t.guest, t.medicationId, { p_offline: true, p_amount: 2, ...clockAt(-40) });
    await resolve(t.guest, conflict_id, resolution);
    await expectStock(t, expected, resolution);
  }
});

test('o mesmo id para outra dose é recusado, em vez de sumir com ela', async () => {
  const t = await team();
  const args = doseArgs(t.medicationId);
  await t.guest.rpc('record_dose', args);
  const other = new Date(ms(args.p_scheduled_at) + 12 * 3_600_000).toISOString();
  await changesNothing(t, 'id repetido', () => fails(t.guest.rpc('record_dose', { ...args, p_scheduled_at: other }), 'invalid'));
});

// ───────────────────────── Revisão de 15/12 ─────────────────────────

const movementsOf = (t) => sql(`select id, kind, amount::float as amount, clock::bigint as clock from public.stock_movements where medication_id = '${t.medicationId}' order by clock, id`);
const countExact = (t, amount, clock) => t.owner.rpc('add_stock_movement', { p_id: uuid(), p_medication: t.medicationId, p_kind: 'COUNT', p_amount: amount, p_clock: clock });
function expectNoTies(t, what) {
  const clocks = movementsOf(t).map((m) => Number(m.clock));
  assert.equal(new Set(clocks).size, clocks.length, `${what}: dois movimentos na mesma hora (${clocks.join(', ')})`);
}

test('estorno nunca empata: uma contagem já na hora anterior empurra o desconto um pouco para frente', async () => {
  const t = await team([], { stock: null });
  const x = Date.now() - 60_000;
  await countExact(t, 20, x - 1);
  const dose = await record(t.owner, t.medicationId, { p_offline: true, p_clock: x });
  const discount = movementsOf(t).find((m) => m.kind === 'DOSE');
  assert.equal(Number(discount.clock), x + 1, 'o desconto devia sair da hora reservada');
  assert.equal(Number(sql(`select stock_clock from public.dose_records where id = '${dose.record_id}'`)[0].stock_clock), x + 1, 'o registro guarda a hora real');
  await expectStock(t, 19, 'antes de desfazer');
  assert.equal((await undo(t.owner, dose.record_id)).status, 'ok');
  expectNoTies(t, 'depois de desfazer');
  await expectStock(t, 20, 'desfazer devolve exatamente a dose, depois da contagem');
});

test('estorno nunca empata: uma contagem na hora reservada de uma dose entra um pouco antes', async () => {
  for (let i = 0; i < 3; i++) {
    const t = await team([], { stock: null });
    const x = Date.now() - 60_000;
    await countExact(t, 10, x - 30_000);
    const dose = await record(t.owner, t.medicationId, { p_offline: true, p_clock: x });
    await countExact(t, 20, x - 1); // outro celular, sem internet, contou "logo antes" da dose
    const count = movementsOf(t).find((m) => m.kind === 'COUNT' && m.amount === 20);
    assert.equal(Number(count.clock), x - 2, 'a contagem devia deixar a hora reservada livre');
    await expectStock(t, 19, 'contagem e depois a dose');
    await undo(t.owner, dose.record_id);
    expectNoTies(t, 'depois de desfazer');
    await expectStock(t, 20, 'o estorno cai entre a contagem e o desconto');
  }
});

test('estorno nunca empata: o desconto adiado de um conflito procura hora livre ao ser decidido', async () => {
  const t = await team(['Carla'], { stock: null });
  const y = Date.now() - 60_000;
  const first = await record(t.owner, t.medicationId);
  const { conflict_id } = await record(t.guest, t.medicationId, { p_offline: true, p_clock: y });
  await countExact(t, 20, y - 1);
  await resolve(t.guest, conflict_id, 'BOTH');
  assert.equal(Number(sql(`select stock_clock from public.dose_conflicts where id = '${conflict_id}'`)[0].stock_clock), y + 1);
  expectNoTies(t, 'depois de decidir');
  await undo(t.owner, first.record_id);
  await undo(t.owner, first.record_id);
  expectNoTies(t, 'depois de desfazer as duas');
  await expectStock(t, 20, 'as duas doses desfeitas: sobra a contagem');
});

test('reenviar o segundo registro de um conflito já decidido dá already_resolved, não conflito de novo', async () => {
  for (const resolution of RESOLUTIONS) {
    const t = await conflicted();
    await resolve(t.owner, t.conflictId, resolution);
    const again = await changesNothing(t, resolution, () => t.guest.rpc('record_dose', t.secondArgs));
    assert.deepEqual(again, { status: 'already_resolved', conflict_id: t.conflictId, record_id: t.recordId, resolution }, resolution);
    const [batch] = await t.guest.rpc('push', { p_operations: [{ fn: 'record_dose', args: t.secondArgs }] });
    assert.equal(batch.status, 'already_resolved', `${resolution}, em lote`);
  }
  const open = await conflicted();
  assert.equal((await open.guest.rpc('record_dose', open.secondArgs)).status, 'conflict', 'controle: sem decisão continua conflito');
});

test('lápide repetida não gasta versão nem gera aviso', async () => {
  const t = await team();
  const doomed = uuid();
  await t.owner.rpc('save_medication', { p_patient: t.patientId, p_id: doomed, p_data: medicationData() });
  await t.owner.rpc('delete_medication', { p_id: doomed });
  const version = () => Number(sql(`select version from public.patients where id = '${t.patientId}'`)[0].version);
  const notices = () => sql(`select count(*)::int as n from realtime.messages where topic = 'patient:${t.patientId}'`)[0].n;
  const before = { version: version(), notices: notices() };
  // Direto na função interna, com a marca que já existe.
  exec(`select private.bury(t.id, t.kind, m) from public.tombstones t, public.members m where t.id = '${doomed}' and m.id = '${t.memberId}'`);
  // E pelos caminhos do app: reenviar a exclusão.
  assert.equal((await t.owner.rpc('delete_medication', { p_id: doomed })).status, 'ok');
  await t.owner.rpc('push', { p_operations: [{ fn: 'delete_medication', args: { p_id: doomed } }] });
  assert.deepEqual({ version: version(), notices: notices() }, before);
  assert.equal(sql(`select count(*)::int as n from public.tombstones where id = '${doomed}'`)[0].n, 1);
});
