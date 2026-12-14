// Sincronização, exclusões, receitas, estoque e aviso em tempo real segundo docs/SERVIDOR.md.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { API, PUBLISHABLE, deleteUser, doseArgs, join, medicationData, newPatient, newUser, patientData, pullAll, sql, stockOf, uuid } from './helpers.mjs';

const TABLES = ['members', 'medications', 'prescriptions', 'dose_records', 'dose_conflicts', 'stock_movements', 'tombstones'];
const CHILDREN = ['prescriptions', 'dose_records', 'dose_conflicts', 'stock_movements'];

const sleep = (time) => new Promise((done) => setTimeout(done, time));
const times = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const byId = (rows) => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
const fails = (promise, code, what = 'chamada') =>
  assert.rejects(promise, (error) => {
    assert.equal(error.message, code, `${what}: erro inesperado`);
    return true;
  }, `${what}: devia ser recusada com '${code}'`);

async function setup(guests = [], options = {}) {
  const owner = await newUser('Joao');
  const p = await newPatient(owner, options);
  const people = [];
  for (const name of guests) {
    const user = await newUser(name);
    user.memberId = await join(owner, p.patientId, user);
    people.push(user);
  }
  owner.memberId = p.memberId;
  return { ...p, owner, people };
}

const pull = (user, patientId, after) => user.rpc('pull_changes', { p_patient: patientId, p_after: after });
const move = (user, medicationId, over = {}) =>
  user.rpc('add_stock_movement', { p_id: uuid(), p_medication: medicationId, p_kind: 'PURCHASE', p_amount: 1, p_clock: Date.now(), ...over });
const prescribe = (user, medicationId, over = {}) =>
  user.rpc('add_prescription', { p_id: uuid(), p_medication: medicationId, p_issued_on: '2026-12-01', p_validity_days: 60, p_prescriber: 'Dra. Teste', p_photo_path: null, ...over });
const record = (user, medicationId, over = {}) => user.rpc('record_dose', doseArgs(medicationId, over));
const undo = (user, recordId) => user.rpc('undo_dose', { p_record: recordId, p_movement_id: uuid() });
const saveMedication = (user, patientId, id, over = {}) => user.rpc('save_medication', { p_patient: patientId, p_id: id, p_data: medicationData(over) });
const serverVersion = (patientId) => Number(sql(`select version from public.patients where id = '${patientId}'`)[0].version);

/** Cópia local como a do celular: aplica só o que chega em cada página. */
class Replica {
  after = 0;
  pages = 0;
  tables = Object.fromEntries(TABLES.map((name) => [name, new Map()]));

  constructor(user, patientId) {
    Object.assign(this, { user, patientId });
  }

  /** Busca e aplica uma página. Devolve `done`. */
  async step() {
    const page = await pull(this.user, this.patientId, this.after);
    const rows = TABLES.flatMap((name) => page[name].map((row) => ({ name, row })));
    assert.ok(rows.length <= 500, `página com ${rows.length} versões`);
    assert.ok(page.next >= this.after, `next voltou de ${this.after} para ${page.next}`);
    assert.ok(page.done || page.next > this.after, 'página sem avanço e sem done: o celular ficaria em laço');
    const versions = rows.map(({ row }) => Number(row.version));
    for (const v of versions) assert.ok(v > this.after && v <= page.next, `versão ${v} fora de (${this.after}, ${page.next}]`);
    assert.equal(new Set(versions).size, versions.length, 'versão repetida na página');
    for (const { name, row } of rows) {
      if (name === 'tombstones') continue;
      assert.ok(!this.tables.tombstones.has(row.id), `${name} ${row.id} ressuscitou`);
      this.tables[name].set(row.id, row);
    }
    for (const mark of page.tombstones) {
      this.tables.tombstones.set(mark.id, mark);
      this.tables[`${mark.kind}s`].delete(mark.id);
      if (mark.kind === 'medication') {
        for (const name of CHILDREN) for (const row of this.tables[name].values()) if (row.medication_id === mark.id) this.tables[name].delete(row.id);
      }
    }
    this.after = page.next;
    this.pages += 1;
    return page.done;
  }

  async catchUp() {
    while (!(await this.step()));
  }

  /** A cópia montada aos poucos tem de ser igual ao banco, linha por linha, e a uma leitura do zero. */
  async assertExact(what) {
    const fresh = await pullAll(this.user, this.patientId);
    for (const name of TABLES) {
      const mine = byId(this.tables[name].values());
      const stored = byId(sql(`select id, version from public.${name} where patient_id = '${this.patientId}'`));
      assert.deepEqual(mine.map((r) => [r.id, Number(r.version)]), stored.map((r) => [r.id, Number(r.version)]), `${what}: ${name} diferente do banco`);
      assert.deepEqual(mine, byId(fresh[name]), `${what}: ${name} diferente da leitura do zero`);
    }
    assert.equal(this.after, serverVersion(this.patientId), `${what}: parou antes da versão atual`);
  }
}

/** Onde, no banco inteiro, ainda aparece algum destes textos. Devolve [{ t: 'esquema.tabela', n }]. O %% é por causa do format(). */
function whereFound(texts) {
  const match = texts.map((x) => `t::text like '%%${x}%%'`).join(' or ').replaceAll("'", "''");
  return sql(`
    select s || '.' || t as t, n from (
      select n.nspname s, c.relname t,
        (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I.%I t where ${match}', n.nspname, c.relname), false, true, '')))[1]::text::int n
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname not like 'pg\\_%' and n.nspname <> 'information_schema'
    ) x where n > 0`);
}

// ───────────────────────── Versões e páginas ─────────────────────────

test('cada linha alterada recebe uma versão nova, única e crescente', async () => {
  const t = await setup(['Carla']);
  const [carla] = t.people;
  let last = serverVersion(t.patientId);
  const steps = {
    'mudar paciente': () => t.owner.rpc('update_patient', { p_patient: t.patientId, p_data: { color: 'azul' } }).catch(() => t.owner.rpc('update_patient', { p_patient: t.patientId, p_data: { name: 'Maria Clara' } })),
    'mudar remédio': () => saveMedication(t.owner, t.patientId, t.medicationId, { dose_amount: 2 }),
    receita: () => prescribe(carla, t.medicationId),
    compra: () => move(carla, t.medicationId),
    dose: () => record(carla, t.medicationId),
    conflito: () => record(t.owner, t.medicationId, { p_offline: true }),
    'saída de membro': () => carla.rpc('leave_patient', { p_patient: t.patientId }),
  };
  for (const [what, step] of Object.entries(steps)) {
    await step();
    const now = serverVersion(t.patientId);
    assert.ok(now > last, `${what}: a versão não subiu`);
    const page = await pull(t.owner, t.patientId, last);
    assert.equal(Number(page.version), now, what);
    assert.equal(Number(page.patient.version), now, what);
    if (what !== 'mudar paciente') assert.ok(TABLES.some((name) => page[name].length), `${what}: nenhuma linha nova`);
    last = now;
  }
  const all = await pullAll(t.owner, t.patientId);
  const versions = TABLES.flatMap((name) => all[name].map((r) => Number(r.version)));
  assert.equal(new Set(versions).size, versions.length, 'versão repetida');
  assert.ok(Math.max(...versions) <= last);
});

test('quem já está em dia recebe uma página vazia', async () => {
  const t = await setup();
  const version = serverVersion(t.patientId);
  const page = await pull(t.owner, t.patientId, version);
  assert.equal(page.done, true);
  assert.equal(Number(page.next), version);
  for (const name of TABLES) assert.deepEqual(page[name], [], name);
});

test('mais de 500 versões chegam em páginas, sem perder nem repetir', async () => {
  const t = await setup(['Carla']);
  const ids = Array.from({ length: 1150 }, uuid);
  for (let from = 0; from < ids.length; from += 25) {
    await Promise.all(ids.slice(from, from + 25).map((p_id, i) => move(i % 2 ? t.owner : t.people[0], t.medicationId, { p_id })));
  }
  const replica = new Replica(t.owner, t.patientId);
  const seen = [];
  const apply = replica.step.bind(replica);
  for (let done = false; !done; ) {
    const before = replica.after;
    done = await apply();
    seen.push(...[...replica.tables.stock_movements.values()].filter((r) => Number(r.version) > before).map((r) => r.id));
  }
  assert.ok(replica.pages >= 3, `só ${replica.pages} páginas`);
  assert.equal(seen.length, new Set(seen).size, 'linha repetida entre páginas');
  for (const id of ids) assert.ok(replica.tables.stock_movements.has(id), `faltou ${id}`);
  await replica.assertExact('páginas');
  assert.equal(stockOf([...replica.tables.stock_movements.values()], t.medicationId), 10 + ids.length);
});

// ───────────────────────── Leitura durante a escrita ─────────────────────────

/** Muitas escritas diferentes, com exclusões, conflitos e decisões. */
async function writeALot(user, t, who) {
  const isOwner = user === t.owner;
  for (let i = 0; i < 12; i++) {
    const at = { p_scheduled_at: `${daysAgo(2 + i)}T23:00:00Z` };
    const dose = await record(user, t.medicationId, { ...at, p_offline: true });
    if (dose.status === 'conflict' && i % 2) await user.rpc('resolve_conflict', { p_conflict: dose.conflict_id, p_resolution: ['KEEP_FIRST', 'USE_SECOND', 'BOTH'][(i + who) % 3] });
    const prescription = uuid();
    await Promise.all([move(user, t.medicationId), prescribe(user, t.medicationId, { p_id: prescription })]);
    if (!isOwner) continue;
    await undo(user, dose.record_id); // pode dar conflict_open; tudo bem
    if (i % 3 === 0) await user.rpc('delete_prescription', { p_id: prescription });
    const medication = uuid();
    await saveMedication(user, t.patientId, medication, { name: `Remédio ${i}` });
    await Promise.all([move(user, medication), record(user, medication, at), prescribe(user, medication)]);
    if (i % 2) await user.rpc('delete_medication', { p_id: medication });
    await user.rpc('update_patient', { p_patient: t.patientId, p_data: { name: `Maria ${i}` } });
  }
}

test('leitores em laço enquanto cinco pessoas escrevem terminam com o estado exato do servidor', async () => {
  const t = await setup(['Carla', 'Rita', 'Pedro', 'Ana'], { stock: 100 });
  const readers = [t.owner, ...t.people].map((user) => new Replica(user, t.patientId));
  let writing = true;
  const reading = Promise.all(readers.map(async (reader, i) => {
    while (writing) {
      await reader.step();
      if (i) await sleep(i * 7);
    }
    await reader.catchUp();
  }));
  await Promise.all([t.owner, ...t.people].map((user, i) => writeALot(user, t, i))).finally(() => (writing = false));
  await reading;
  assert.ok(readers[0].pages > 20, `o leitor leu só ${readers[0].pages} vezes durante a escrita`);
  for (const reader of readers) await reader.assertExact(`leitor ${reader.user.name}`);
});

test('uma escrita lenta não deixa versões escaparem do leitor', async () => {
  // Uma transação grava e demora 3 s para confirmar. Se outra pudesse confirmar uma versão maior
  // antes dela, o leitor avançaria e nunca mais veria a primeira.
  const t = await setup(['Carla']);
  const [carla] = t.people;
  const [slowId, fastId] = [uuid(), uuid()];
  const command = `begin;
    select set_config('request.jwt.claims', '${JSON.stringify({ sub: t.owner.id, role: 'authenticated' })}', true);
    set local role authenticated;
    select public.add_stock_movement('${slowId}', '${t.medicationId}', 'PURCHASE', 5, ${Date.now()});
    select pg_sleep(3);
    commit;`;
  const helpers = new URL('./helpers.mjs', import.meta.url).href;
  const slow = promisify(execFile)(process.execPath, ['--input-type=module', '-e', `import { exec } from ${JSON.stringify(helpers)}; exec(${JSON.stringify(command)});`]);
  slow.catch(() => {}); // o erro aparece no await abaixo
  const sleeping = () => sql(`select pid from pg_stat_activity where wait_event = 'PgSleep' and query like '%${slowId}%'`).length > 0;
  for (let i = 0; !sleeping(); i++) {
    if (i > 150) {
      await slow;
      assert.fail('a transação lenta não começou');
    }
    await sleep(100);
  }
  const reader = new Replica(t.owner, t.patientId);
  let finished = false;
  const fast = move(carla, t.medicationId, { p_id: fastId });
  const both = Promise.all([slow, fast]).finally(() => (finished = true));
  while (!finished) {
    await reader.step();
    await sleep(50);
  }
  await both;
  await reader.catchUp();
  assert.ok(reader.tables.stock_movements.has(fastId), 'faltou a escrita rápida');
  assert.ok(reader.tables.stock_movements.has(slowId), 'a escrita lenta escapou do leitor');
  await reader.assertExact('escrita lenta');
});

// ───────────────────────── Exclusões ─────────────────────────

test('excluir receita, dose e conflito deixa só a marca, e o outro celular acompanha', async () => {
  const t = await setup(['Carla']);
  const [carla] = t.people;
  const prescription = uuid();
  await prescribe(carla, t.medicationId, { p_id: prescription });
  const a = await record(t.owner, t.medicationId);
  const b = await record(carla, t.medicationId, { p_offline: true });
  await t.owner.rpc('resolve_conflict', { p_conflict: b.conflict_id, p_resolution: 'KEEP_FIRST' });
  const replica = new Replica(carla, t.patientId);
  await replica.catchUp();
  assert.ok(replica.tables.dose_conflicts.has(b.conflict_id));

  for (let i = 0; i < 2; i++) assert.equal((await t.owner.rpc('delete_prescription', { p_id: prescription })).status, 'ok');
  await undo(t.owner, a.record_id);
  await replica.catchUp();
  await replica.assertExact('exclusões');
  for (const [kind, id] of [['prescription', prescription], ['dose_record', a.record_id], ['dose_conflict', b.conflict_id]]) {
    assert.equal(replica.tables[`${kind}s`].size, 0, kind);
    assert.deepEqual(sql(`select id from public.${kind}s where id = '${id}'`), [], `${kind}: a linha continua no banco`);
    const mark = replica.tables.tombstones.get(id);
    assert.equal(mark?.kind, kind);
    assert.equal(mark.deleted_by, t.owner.memberId);
    assert.deepEqual(Object.keys(mark).sort(), ['deleted_at', 'deleted_by', 'id', 'kind', 'patient_id', 'version'], 'a marca não leva dados');
  }
});

test('excluir remédio leva receitas, doses, conflitos e estoque, e nada ressuscita', async () => {
  const t = await setup(['Carla']);
  const [carla] = t.people;
  const prescription = uuid();
  const movement = uuid();
  const dose = doseArgs(t.medicationId);
  const second = doseArgs(t.medicationId, { p_offline: true });
  await prescribe(carla, t.medicationId, { p_id: prescription });
  await move(carla, t.medicationId, { p_id: movement });
  await t.owner.rpc('record_dose', dose);
  const conflict = await carla.rpc('record_dose', second);
  const replica = new Replica(carla, t.patientId);
  await replica.catchUp();

  for (let i = 0; i < 2; i++) assert.equal((await t.owner.rpc('delete_medication', { p_id: t.medicationId })).status, 'ok');
  const check = async (what) => {
    for (const name of CHILDREN) assert.deepEqual(sql(`select id from public.${name} where medication_id = '${t.medicationId}'`), [], `${what}: sobrou em ${name}`);
    assert.deepEqual(sql(`select id from public.medications where id = '${t.medicationId}'`), [], `${what}: o remédio voltou`);
    await replica.catchUp();
    await replica.assertExact(what);
  };
  await check('exclusão');

  // Reenvios e escritas atrasadas de outros celulares.
  assert.equal((await saveMedication(t.owner, t.patientId, t.medicationId)).status, 'deleted');
  for (const id of [prescription, uuid()]) assert.equal((await prescribe(carla, t.medicationId, { p_id: id })).status, 'deleted');
  for (const id of [movement, uuid()]) assert.equal((await move(carla, t.medicationId, { p_id: id })).status, 'deleted');
  assert.equal((await t.owner.rpc('record_dose', dose)).status, 'deleted');
  assert.equal((await carla.rpc('record_dose', second)).status, 'deleted');
  await carla.rpc('resolve_conflict', { p_conflict: conflict.conflict_id, p_resolution: 'BOTH' }).catch((e) => assert.equal(e.message, 'not_found'));
  await undo(t.owner, dose.p_id).catch((e) => assert.equal(e.message, 'not_found'));
  await check('reenvios');
});

test('receita excluída não volta com o reenvio', async () => {
  const t = await setup();
  const p_id = uuid();
  await prescribe(t.owner, t.medicationId, { p_id });
  await t.owner.rpc('delete_prescription', { p_id });
  assert.equal((await prescribe(t.owner, t.medicationId, { p_id })).status, 'deleted');
  assert.deepEqual((await pullAll(t.owner, t.patientId)).prescriptions, []);
});

test('excluir o remédio enquanto outros escrevem nele não deixa linhas órfãs', async () => {
  const t = await setup(['Carla', 'Rita']);
  for (let round = 0; round < 4; round++) {
    const medication = uuid();
    await saveMedication(t.owner, t.patientId, medication);
    const writes = times(18, (i) => {
      const user = [t.owner, ...t.people][i % 3];
      if (i % 3 === 0) return move(user, medication);
      if (i % 3 === 1) return record(user, medication, { p_offline: i % 2 === 0, p_scheduled_at: `${daysAgo(2 + (i % 4))}T23:00:00Z` });
      return prescribe(user, medication);
    });
    const [results] = await Promise.all([writes, t.owner.rpc('delete_medication', { p_id: medication })]);
    for (const r of results) assert.ok(['ok', 'deleted', 'conflict', 'already_recorded'].includes(r.status), r.status);
    for (const name of CHILDREN) assert.deepEqual(sql(`select id from public.${name} where medication_id = '${medication}'`), [], name);
  }
  const replica = new Replica(t.owner, t.patientId);
  await replica.catchUp();
  await replica.assertExact('exclusão concorrente');
});

// ───────────────────────── Apagar tudo ─────────────────────────

/** O servidor lembra o id apagado para ele não ser recriado; isso pode ficar numa tabela própria do esquema `private`. */
const keepsOnlyPatientId = (table) => table.startsWith('private.') && !['private.invites', 'private.invite_attempts', 'private.undone', 'private.photos_to_delete'].includes(table);

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const upload = (user, path) => user.http('POST', `/storage/v1/object/prescriptions/${path}`, { body: JPEG, headers: { 'Content-Type': 'image/jpeg' } });

/** Um paciente com um pouco de tudo. Devolve também os ids criados. */
async function fullPatient() {
  const t = await setup(['Carla']);
  const [carla] = t.people;
  const [prescription, removed, movement] = [uuid(), uuid(), uuid()];
  const photo = `${t.patientId}/${prescription}.jpg`;
  const sent = await upload(carla, photo);
  assert.ok(sent.ok, `envio da foto: ${JSON.stringify(sent.data)}`);
  await prescribe(carla, t.medicationId, { p_id: prescription, p_photo_path: photo });
  await prescribe(carla, t.medicationId, { p_id: removed });
  await t.owner.rpc('delete_prescription', { p_id: removed });
  await move(carla, t.medicationId, { p_id: movement });
  const a = await record(t.owner, t.medicationId);
  const b = await record(carla, t.medicationId, { p_offline: true });
  const gone = await record(carla, t.medicationId, { p_scheduled_at: `${daysAgo(3)}T23:00:00Z` });
  await undo(carla, gone.record_id);
  const invite = await t.owner.rpc('create_invite', { p_patient: t.patientId });
  const ids = [t.patientId, t.medicationId, t.memberId, carla.memberId, prescription, removed, movement, a.record_id, b.conflict_id, gone.record_id, invite.invite_id];
  return { ...t, carla, photo, code: invite.code, ids };
}

test('apagar o paciente apaga tudo, conferido no banco inteiro', async () => {
  const t = await fullPatient();
  const other = await newPatient(t.owner);
  const control = whereFound(t.ids).map((x) => x.t);
  for (const name of ['patients', ...TABLES]) assert.ok(control.includes(`public.${name}`), `a busca devia achar public.${name} antes: ${control}`);
  assert.ok(control.includes('private.invites') && control.includes('storage.objects'), `busca incompleta: ${control}`);

  assert.equal((await t.owner.rpc('delete_patient', { p_patient: t.patientId })).status, 'ok');
  const left = whereFound(t.ids).map((x) => x.t);
  // Ficam só o aviso em tempo real (versão e canal, descartado sozinho) e a foto à espera da limpeza.
  const allowed = (name) => name.startsWith('realtime.messages') || name === 'private.photos_to_delete' || name === 'storage.objects';
  assert.deepEqual(left.filter((name) => !allowed(name) && !keepsOnlyPatientId(name)), [], 'sobraram dados do paciente');
  const others = whereFound(t.ids.filter((id) => id !== t.patientId)).map((x) => x.t);
  assert.deepEqual(others.filter((name) => !allowed(name)), [], 'sobraram ids ligados ao paciente');
  if (left.includes('storage.objects')) {
    assert.equal(sql(`select path from private.photos_to_delete where path = '${t.photo}'`).length, 1, 'a foto ficou e não está na fila para apagar');
  }
  for (const user of [t.owner, t.carla]) {
    await fails(pull(user, t.patientId, 0), 'not_found');
    assert.ok(!(await user.rpc('my_patients')).some((p) => p.patient_id === t.patientId));
    const photo = await user.http('GET', `/storage/v1/object/authenticated/prescriptions/${t.photo}`);
    assert.ok(!photo.ok, 'a foto ainda abre');
  }
  assert.equal((await (await newUser('Rita')).rpc('preview_invite', { p_code: t.code })).status, 'invalid_code');
  // O outro paciente da mesma pessoa continua inteiro.
  assert.equal((await pullAll(t.owner, other.patientId)).medications.length, 1);
});

test('apagar o paciente enquanto outros escrevem e entram não deixa nada para trás', async () => {
  for (let round = 0; round < 4; round++) {
    const t = await setup(['Carla']);
    const [carla] = t.people;
    const rita = await newUser('Rita');
    const { code } = await t.owner.rpc('create_invite', { p_patient: t.patientId });
    const attempts = [
      ...Array.from({ length: 6 }, () => move(carla, t.medicationId)),
      ...Array.from({ length: 6 }, (_, i) => record(carla, t.medicationId, { p_scheduled_at: `${daysAgo(2 + i)}T23:00:00Z` })),
      saveMedication(t.owner, t.patientId, uuid()),
      t.owner.rpc('create_invite', { p_patient: t.patientId }),
      rita.rpc('accept_invite', { p_code: code, p_display_name: 'Rita' }),
    ];
    const [done, ...results] = await Promise.allSettled([t.owner.rpc('delete_patient', { p_patient: t.patientId }), ...attempts]);
    assert.equal(done.status, 'fulfilled', done.reason?.message);
    for (const r of results) if (r.status === 'rejected') assert.equal(r.reason.message, 'not_found', 'erro de uma escrita atrasada');
    const left = whereFound([t.patientId]).map((x) => x.t).filter((name) => !name.startsWith('realtime.messages') && !keepsOnlyPatientId(name));
    assert.deepEqual(left, [], `rodada ${round}`);
  }
});

test('id de paciente apagado não pode ser recriado por um reenvio atrasado', async () => {
  const owner = await newUser('Joao');
  const args = { p_id: uuid(), p_display_name: 'Joao', p_data: patientData() };
  await owner.rpc('create_patient', args);
  await owner.rpc('delete_patient', { p_patient: args.p_id });
  for (const user of [owner, await newUser('Rita')]) {
    await fails(user.rpc('create_patient', args), 'not_found');
    assert.deepEqual(await user.rpc('my_patients'), []);
  }
});

test('foto de receita ou de remédio excluído entra na fila para apagar', async () => {
  const t = await setup();
  for (const remove of [(prescription) => t.owner.rpc('delete_prescription', { p_id: prescription }), () => t.owner.rpc('delete_medication', { p_id: t.medicationId })]) {
    const prescription = uuid();
    const path = `${t.patientId}/${prescription}.jpg`;
    assert.ok((await upload(t.owner, path)).ok);
    await prescribe(t.owner, t.medicationId, { p_id: prescription, p_photo_path: path });
    await remove(prescription);
    const [{ stored, queued }] = sql(`select (select count(*)::int from storage.objects where name = '${path}') stored, (select count(*)::int from private.photos_to_delete where path = '${path}') queued`);
    assert.ok(stored === 0 || queued === 1, 'foto órfã');
  }
});

// ───────────────────────── Conta apagada ─────────────────────────

test('apagar a conta de um convidado preserva o histórico com o nome dele', async () => {
  const t = await setup(['Carla']);
  const [carla] = t.people;
  const prescription = uuid();
  const a = await record(carla, t.medicationId, { p_amount: 2 });
  await prescribe(carla, t.medicationId, { p_id: prescription });
  await move(carla, t.medicationId, { p_amount: 30 });
  const replica = new Replica(t.owner, t.patientId);
  await replica.catchUp();
  const before = { ...replica.tables, dose: replica.tables.dose_records.get(a.record_id) };
  const movements = byId(before.stock_movements.values());

  await deleteUser(carla);
  await replica.catchUp(); // a saída tem de chegar pela leitura incremental
  await replica.assertExact('conta apagada');
  const member = replica.tables.members.get(carla.memberId);
  assert.equal(member.display_name, 'Carla');
  assert.ok(member.removed_at, 'quem apagou a conta não é mais membro ativo');
  assert.notEqual(member.user_id, carla.id);
  assert.deepEqual(replica.tables.dose_records.get(a.record_id), before.dose);
  assert.equal(replica.tables.prescriptions.get(prescription).created_by, carla.memberId);
  assert.deepEqual(byId(replica.tables.stock_movements.values()), movements);

  // O servidor continua funcionando sobre esse histórico.
  const again = await record(t.owner, t.medicationId);
  assert.equal(again.status, 'already_recorded');
  assert.equal(again.recorded_by_name, 'Carla');
  assert.equal((await undo(t.owner, a.record_id)).status, 'ok');
  assert.equal(stockOf((await pullAll(t.owner, t.patientId)).stock_movements, t.medicationId), 40);
});

test('a conta do principal só pode ser apagada depois de passar o papel', async () => {
  const t = await setup(['Carla']);
  const [carla] = t.people;
  await assert.rejects(deleteUser(t.owner), undefined, 'apagou a conta do principal');
  const principals = () => sql(`select id from public.members where patient_id = '${t.patientId}' and role = 'PRINCIPAL' and removed_at is null`).map((m) => m.id);
  assert.deepEqual(principals(), [t.memberId]);
  assert.equal((await t.owner.rpc('my_patients')).length, 1, 'a conta continua funcionando');
  await t.owner.rpc('transfer_principal', { p_patient: t.patientId, p_member: carla.memberId });
  await deleteUser(t.owner);
  assert.deepEqual(principals(), [carla.memberId]);
  const { members } = await pullAll(carla, t.patientId);
  assert.equal(members.find((m) => m.id === t.memberId).display_name, 'Joao');
});

test('apagar a conta do principal durante a transferência nunca deixa o paciente sem principal', async () => {
  for (let round = 0; round < 4; round++) {
    const t = await setup(['Carla']);
    const [carla] = t.people;
    const transfer = () => t.owner.rpc('transfer_principal', { p_patient: t.patientId, p_member: carla.memberId });
    await Promise.allSettled(round % 2 ? [transfer(), deleteUser(carla)] : [transfer(), deleteUser(t.owner)]);
    const principals = sql(`select user_id from public.members where patient_id = '${t.patientId}' and role = 'PRINCIPAL' and removed_at is null`);
    assert.equal(principals.length, 1, `rodada ${round}`);
    assert.ok(sql(`select id from auth.users where id = '${principals[0].user_id}'`).length, 'o principal é uma conta que não existe mais');
  }
});

// ───────────────────────── Receitas e estoque ─────────────────────────

test('receita: guarda os dados, define o autor e aceita reenvio', async () => {
  const t = await setup(['Carla']);
  const [carla] = t.people;
  const p_id = uuid();
  const p_photo_path = `${t.patientId}/${p_id}.jpg`;
  await upload(carla, p_photo_path);
  const args = { p_id, p_issued_on: '2026-11-30', p_validity_days: 30, p_prescriber: 'Dr. Exemplo', p_photo_path };
  assert.deepEqual(await prescribe(carla, t.medicationId, args), { status: 'ok' });
  const before = (await pullAll(carla, t.patientId)).prescriptions;
  for (const r of await times(10, () => prescribe(carla, t.medicationId, args))) assert.deepEqual(r, { status: 'ok' });
  const { prescriptions } = await pullAll(carla, t.patientId);
  assert.deepEqual(prescriptions, before);
  const [row] = prescriptions;
  assert.deepEqual(
    [row.id, row.medication_id, row.issued_on, row.validity_days, row.prescriber, row.photo_path, row.created_by],
    [p_id, t.medicationId, '2026-11-30', 30, 'Dr. Exemplo', p_photo_path, carla.memberId],
  );
});

test('receita com caminho de foto ou valores errados é recusada', async () => {
  const t = await setup();
  const p_id = uuid();
  const invalid = {
    'foto de outro paciente': { p_photo_path: `${uuid()}/${p_id}.jpg` },
    'foto de outra receita': { p_photo_path: `${t.patientId}/${uuid()}.jpg` },
    'outra extensão': { p_photo_path: `${t.patientId}/${p_id}.png` },
    'caminho com ..': { p_photo_path: `${t.patientId}/../${t.patientId}/${p_id}.jpg` },
    'validade negativa': { p_validity_days: -1 },
    'médico enorme': { p_prescriber: 'x'.repeat(100_000) },
    'data infinita': { p_issued_on: 'infinity' },
  };
  for (const [what, over] of Object.entries(invalid)) await fails(prescribe(t.owner, t.medicationId, { p_id, ...over }), 'invalid', what);
  assert.deepEqual((await pullAll(t.owner, t.patientId)).prescriptions, []);
});

test('movimento de estoque: valores aceitos, recusados e reenviados', async () => {
  const t = await setup();
  const invalid = {
    'compra zero': { p_amount: 0 },
    'compra negativa': { p_amount: -1 },
    'compra NaN': { p_amount: 'NaN' },
    'compra infinita': { p_amount: 'Infinity' },
    'compra absurda': { p_amount: 1e30 },
    'contagem negativa': { p_kind: 'COUNT', p_amount: -1 },
    'contagem NaN': { p_kind: 'COUNT', p_amount: 'NaN' },
    'dose pela porta errada': { p_kind: 'DOSE', p_amount: -1 },
    'tipo desconhecido': { p_kind: 'GIFT' },
    'tipo nulo': { p_kind: null },
    'quantidade nula': { p_amount: null },
  };
  for (const [what, over] of Object.entries(invalid)) await fails(move(t.owner, t.medicationId, over), 'invalid', what);
  const stock = async () => stockOf((await pullAll(t.owner, t.patientId)).stock_movements, t.medicationId);
  assert.equal(await stock(), 10);
  const args = { p_id: uuid(), p_amount: 30, p_clock: Date.now() };
  for (const r of await times(10, () => move(t.owner, t.medicationId, args))) assert.equal(r.status, 'ok');
  assert.equal(await stock(), 40, 'a mesma compra 10 vezes conta uma');
  assert.equal((await move(t.owner, t.medicationId, { p_kind: 'COUNT', p_amount: 0, p_clock: Date.now() + 1 })).status, 'ok');
  assert.equal(await stock(), 0, 'contagem zero');
});

test('relógio adiantado, muito ou pouco, é trocado pela hora do servidor', async () => {
  const t = await setup([], { stock: null });
  const clockOf = async (p_clock, action) => {
    const id = uuid();
    await action(id, p_clock);
    return Number(sql(`select clock from public.stock_movements where id = '${id}'`)[0].clock);
  };
  const actions = {
    contagem: (p_id, p_clock) => move(t.owner, t.medicationId, { p_id, p_clock, p_kind: 'COUNT', p_amount: 10 }),
    dose: (p_movement_id, p_clock) => record(t.owner, t.medicationId, { p_movement_id, p_clock }),
  };
  for (const [what, action] of Object.entries(actions)) {
    const stored = await clockOf(Date.now() + 365 * 86_400_000, action);
    assert.ok(Math.abs(stored - Date.now()) < 60_000, `${what}: gravou ${new Date(stored).toISOString()}`);
  }
  // A dose dada depois da contagem "do futuro" ainda desconta.
  assert.equal(stockOf((await pullAll(t.owner, t.patientId)).stock_movements, t.medicationId), 9);
  const stored = await clockOf(Date.now() + 4 * 60_000, actions.contagem);
  assert.ok(stored <= Date.now() + 5_000, `gravou ${new Date(stored).toISOString()}`);
});

test('criar o mesmo paciente e o mesmo remédio 10 vezes em paralelo cria um só', async () => {
  const owner = await newUser('Joao');
  const [patient, medication] = [uuid(), uuid()];
  const created = await times(10, () => owner.rpc('create_patient', { p_id: patient, p_display_name: 'Joao', p_data: patientData() }));
  for (const r of created) assert.deepEqual(r, created[0]);
  for (const r of await times(10, () => saveMedication(owner, patient, medication))) assert.equal(r.status, 'ok');
  const all = await pullAll(owner, patient);
  assert.equal(all.members.length, 1);
  assert.equal(all.medications.length, 1);
});

// ───────────────────────── Aviso em tempo real ─────────────────────────

/** Entra no canal do paciente por WebSocket. Devolve a situação da entrada e os avisos que chegarem. */
async function listen(user, patientId, { isPrivate = true } = {}) {
  const ws = new WebSocket(`${API.replace('http', 'ws')}/realtime/v1/websocket?apikey=${PUBLISHABLE}&vsn=1.0.0`);
  const events = [];
  const topic = `realtime:patient:${patientId}`;
  const status = await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('o canal não respondeu em 20 s')), 20_000);
    ws.onerror = () => fail(new Error('WebSocket recusado'));
    ws.onopen = () => ws.send(JSON.stringify({ topic, event: 'phx_join', ref: '1', join_ref: '1', payload: { access_token: user.token, config: { private: isPrivate, broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [] } } }));
    ws.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.event === 'phx_reply' && message.ref === '1') {
        clearTimeout(timer);
        done(message.payload.status);
      } else if (message.event === 'broadcast') events.push(message.payload);
    };
  });
  return { status, events, close: () => ws.close() };
}

async function until(check, time = 10_000) {
  for (const end = Date.now() + time; Date.now() < end; await sleep(50)) if (check()) return true;
  return false;
}

/** Só `version`; o Realtime acrescenta um `id` aleatório do próprio aviso, que não é dado do paciente. */
function assertOnlyVersion(payload, messageId) {
  const { version, id, ...rest } = payload;
  assert.deepEqual(rest, {}, 'o aviso leva dados além da versão');
  assert.equal(typeof version, 'number');
  if (messageId) assert.ok(id === undefined || id === messageId, 'id que não é o do aviso');
}

test('membro recebe o aviso só com a versão; estranho e ex-membro não entram no canal', async () => {
  const t = await setup(['Carla', 'Rita']);
  const [carla, rita] = t.people;
  const stranger = await newUser('Estranho');
  await t.owner.rpc('remove_member', { p_patient: t.patientId, p_member: rita.memberId });
  const channels = await Promise.all([listen(carla, t.patientId), listen(stranger, t.patientId), listen(rita, t.patientId), listen(stranger, t.patientId, { isPrivate: false })]);
  const [member, outsider, former, open] = channels;
  try {
    assert.equal(member.status, 'ok', 'membro ativo');
    assert.equal(outsider.status, 'error', 'estranho');
    assert.equal(former.status, 'error', 'ex-membro');
    await record(t.owner, t.medicationId, { p_note: 'segredo' });
    const version = serverVersion(t.patientId);
    assert.ok(await until(() => member.events.some((e) => e.payload.version === version)), `o aviso da versão ${version} não chegou: ${JSON.stringify(member.events)}`);
    for (const e of member.events) {
      assert.equal(e.event, 'changed');
      assertOnlyVersion(e.payload, e.meta?.id);
    }
    await sleep(500);
    for (const channel of [outsider, former, open]) assert.deepEqual(channel.events, [], 'aviso entregue a quem não é membro');
  } finally {
    for (const channel of channels) channel.close();
  }
});

test('os avisos gravados têm só a versão, no canal privado, e o último é o da versão atual', async () => {
  const t = await setup(['Carla']);
  const channel = await listen(t.people[0], t.patientId); // garante que as partições do dia existam
  channel.close();
  const actions = [
    () => t.owner.rpc('update_patient', { p_patient: t.patientId, p_data: { name: 'Maria Clara' } }),
    () => saveMedication(t.owner, t.patientId, t.medicationId, { name: 'Enalapril' }),
    () => move(t.people[0], t.medicationId),
    () => prescribe(t.people[0], t.medicationId),
    () => record(t.people[0], t.medicationId),
    () => t.owner.rpc('delete_medication', { p_id: t.medicationId }),
    () => t.people[0].rpc('leave_patient', { p_patient: t.patientId }),
  ];
  for (const action of actions) {
    await action();
    const messages = sql(`select id, topic, event, private, payload from realtime.messages where topic like '%${t.patientId}%'`);
    assert.ok(messages.length, 'nenhum aviso gravado');
    for (const m of messages) {
      assert.equal(m.topic, `patient:${t.patientId}`);
      assert.equal(m.event, 'changed');
      assert.equal(m.private, true);
      assertOnlyVersion(m.payload, m.id);
    }
    const last = Math.max(...messages.map((m) => m.payload.version));
    assert.equal(last, serverVersion(t.patientId), `sem aviso da última mudança: ${action}`);
  }
});

test('apagar contas enquanto se aceita convite, remove e registra dose não causa impasse', async () => {
  for (let round = 0; round < 12; round++) {
    const owner = await newUser('Joao');
    const guest = await newUser('Carla');
    const [a, b] = [await newPatient(owner), await newPatient(owner)];
    const members = [await join(owner, a.patientId, guest), await join(owner, b.patientId, guest)];
    const { code } = await owner.rpc('create_invite', { p_patient: a.patientId });
    await owner.rpc('remove_member', { p_patient: a.patientId, p_member: members[0] });
    const results = await Promise.allSettled([
      guest.rpc('accept_invite', { p_code: code, p_display_name: 'Carla' }),
      deleteUser(guest),
      guest.rpc('record_dose', doseArgs(b.medicationId)),
      owner.rpc('remove_member', { p_patient: b.patientId, p_member: members[1] }),
      owner.rpc('record_dose', doseArgs(a.medicationId)),
      guest.rpc('leave_patient', { p_patient: a.patientId }),
    ]);
    for (const r of results) if (r.status === 'rejected') assert.match(r.reason.message, /^(not_found|not_authenticated|forbidden)$/);
    assert.equal(results[1].status, 'fulfilled', 'a conta foi apagada');
    assert.equal(sql(`select 1 from public.members where patient_id in ('${a.patientId}', '${b.patientId}') and user_id is null and removed_at is null`).length, 0);
  }
});

test('quantidade com milhares de casas decimais é recusada; frações comuns passam', async () => {
  const t = await setup([]);
  await assert.rejects(t.owner.http('POST', '/rest/v1/rpc/record_dose', { body: doseArgs(t.medicationId, { p_amount: `1.${'1'.repeat(5000)}` }) }).then((r) => {
    if (!r.ok) throw new Error(r.data.message);
  }), { message: 'invalid' });
  assert.equal((await t.owner.rpc('record_dose', doseArgs(t.medicationId, { p_amount: 1 / 3 }))).status, 'ok');
});
