// Permissões do servidor, escritas só a partir de docs/SERVIDOR.md.
// João é principal da Maria e do Pedro. Carla é convidada só da Maria; Rui, só do Pedro.
// Bia foi removida dos dois e continua com o login antigo. Estranho nunca teve vínculo.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { after, before, describe, test } from 'node:test';

import { API, PUBLISHABLE, deleteUser, doseArgs, exec, http, join, medicationData, newPatient, newUser, patientData, pullAll, sql, uuid } from './helpers.mjs';

const TABLES = ['patients', 'members', 'medications', 'prescriptions', 'dose_records', 'dose_conflicts', 'stock_movements', 'tombstones'];
const ERRORS = ['not_authenticated', 'not_found', 'forbidden', 'invalid', 'limit', 'consent_required', 'self_exists'];
// A conta de cada cuidador (user_id) não é lida pela API: em members, só estas colunas.
const MEMBER_COLUMNS = 'id,patient_id,role,display_name,joined_at,removed_at,version';
const cols = (table) => (table === 'members' ? MEMBER_COLUMNS : '*');
const BUCKET = 'prescriptions';
const JPEG = { 'Content-Type': 'image/jpeg' };
const DAY = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
const MORNING = `${DAY}T11:00:00Z`; // 08:00 em São Paulo; doseArgs usa 20:00

// ---------------------------------------------------------------- apoio

const people = [];
async function person(name) {
  const user = await newUser(name);
  people.push(user);
  return user;
}

/** Chamada com o login da pessoa; `null` = sem login. */
const request = (user, method, path, options) => (user ? user.http(method, path, options) : http(method, path, options));
const call = (user, fn, args = {}) => request(user, 'POST', `/rest/v1/rpc/${fn}`, { body: args });
const show = (res) => `${res.status} ${JSON.stringify(res.data)?.slice(0, 300)}`;
const keyOf = (table) => (table === 'patients' ? 'id' : 'patient_id');
const list = (ids) => ids.map((id) => `'${id}'`).join(',');

function expectError(res, code, label) {
  assert.ok(!res.ok, `${label}: deveria ser recusado com ${code}, mas veio ${show(res)}`);
  assert.equal(res.data?.message, code, `${label}: erro errado (${show(res)})`);
}

/** Qualquer erro do contrato serve, mas não um erro cru do banco. */
function expectAnyError(res, label) {
  assert.ok(!res.ok, `${label}: deveria ser recusado, mas veio ${show(res)}`);
  assert.ok(ERRORS.includes(res.data?.message), `${label}: o erro não é um dos códigos do contrato (${show(res)})`);
}

/** Recusa por falta de privilégio no banco (não por filtro de linha nem por pedido malformado). */
function expectNoPrivilege(res, label) {
  assert.ok([401, 403].includes(res.status), `${label}: esperava 401/403, veio ${show(res)}`);
  assert.equal(res.data?.code, '42501', `${label}: esperava falta de privilégio (42501), veio ${show(res)}`);
}

const patientTables = () =>
  sql(`select table_schema || '.' || table_name as name from information_schema.columns
       join information_schema.tables using (table_schema, table_name)
       where column_name = 'patient_id' and table_schema in ('public', 'private') and table_type = 'BASE TABLE' order by 1`).map((r) => r.name);
let scoped;

/** Tudo o que existe no servidor sobre os pacientes, inclusive convites e fotos. */
function snapshot(...ids) {
  scoped ??= patientTables();
  const parts = [
    ['public.patients', `select * from public.patients where id in (${list(ids)})`],
    ...scoped.map((name) => [name, `select * from ${name} where patient_id in (${list(ids)})`]),
    ['fotos', `select id, name, version, metadata, updated_at from storage.objects where bucket_id = '${BUCKET}' and split_part(name, '/', 1) in (${list(ids)})`],
  ];
  const rows = sql(parts.map(([name, query]) => `select '${name}' as t, (select coalesce(json_agg(x order by to_jsonb(x)::text), '[]') from (${query}) x) as rows`).join(' union all '));
  return Object.fromEntries(rows.map((r) => [r.t, r.rows]));
}

function expectUnchanged(beforeState, ids, label) {
  assert.deepEqual(snapshot(...ids), beforeState, `${label}: a chamada foi recusada, mas algo mudou no banco`);
}

const upload = (user, path, bytes = photo('teste'), headers = {}, method = 'POST') =>
  request(user, method, `/storage/v1/object/${BUCKET}/${path}`, { body: bytes, headers: { ...JPEG, ...headers } });
const download = (user, path) => request(user, 'GET', `/storage/v1/object/authenticated/${BUCKET}/${path}`);
const photo = (mark) => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`FOTO-${mark}`), Buffer.from([0xff, 0xd9])]));
const exists = (path) => sql(`select 1 as um from storage.objects where bucket_id = '${BUCKET}' and name = '${path}'`).length === 1;

const prescriptionArgs = (medication, over = {}) => ({
  p_id: uuid(),
  p_medication: medication,
  p_issued_on: '2026-12-01',
  p_validity_days: 30,
  p_prescriber: 'Dra. Teste',
  p_photo_path: null,
  ...over,
});
const undoArgs = (record, over = {}) => ({ p_record: record, p_movement_id: uuid(), ...over });
const purchaseArgs = (medication, over = {}) => ({ p_id: uuid(), p_medication: medication, p_kind: 'PURCHASE', p_amount: 5, p_clock: Date.now(), ...over });

async function addMedication(c, over = {}) {
  const id = uuid();
  assert.equal((await c.principal.rpc('save_medication', { p_patient: c.patientId, p_id: id, p_data: medicationData(over) })).status, 'ok');
  return id;
}

async function addDose(user, medication, over = {}) {
  const res = await user.rpc('record_dose', doseArgs(medication, over));
  assert.equal(res.status, 'ok', `preparo: record_dose devolveu ${JSON.stringify(res)}`);
  return res.record_id;
}

/** João registra, o convidado registra a mesma dose sem internet. */
async function addConflict(c, medication) {
  const recordId = await addDose(c.principal, medication);
  const res = await c.guest.rpc('record_dose', doseArgs(medication, { p_offline: true, p_note: `conflito ${c.tag}` }));
  assert.equal(res.status, 'conflict', `preparo: esperava conflito, veio ${JSON.stringify(res)}`);
  return { recordId, conflictId: res.conflict_id };
}

/** Paciente com principal, convidado ativo e uma pessoa já removida. */
async function careTeam(tag, principal, guest, removed) {
  const { patientId, medicationId, memberId } = await newPatient(principal, {
    patient: { name: `Paciente ${tag}` },
    medication: { name: `Remedio ${tag}`, instructions: `Instrucao ${tag}` },
  });
  const guestMember = await join(principal, patientId, guest);
  const removedMember = await join(principal, patientId, removed);
  const removedRecord = await addDose(removed, medicationId, { p_scheduled_at: MORNING, p_taken_at: MORNING, p_note: `nota ${tag}` });
  await principal.rpc('remove_member', { p_patient: patientId, p_member: removedMember });
  return { tag, principal, guest, removed, patientId, medicationId, memberId, guestMember, removedMember, removedRecord };
}

/** Deixa pelo menos uma linha em cada tabela e uma foto em uso. */
async function fillTables(c) {
  Object.assign(c, await addConflict(c, c.medicationId));
  c.prescriptionId = uuid();
  c.photoPath = `${c.patientId}/${c.prescriptionId}.jpg`;
  const sent = await upload(c.guest, c.photoPath, photo(c.tag));
  assert.ok(sent.ok, `preparo: convidado não conseguiu enviar a foto (${show(sent)})`);
  await c.guest.rpc('add_prescription', prescriptionArgs(c.medicationId, { p_id: c.prescriptionId, p_photo_path: c.photoPath }));
  c.movementId = uuid();
  await c.guest.rpc('add_stock_movement', purchaseArgs(c.medicationId, { p_id: c.movementId }));

  // Excluídos: ficam só as lápides.
  c.deletedMedication = await addMedication(c);
  await c.principal.rpc('delete_medication', { p_id: c.deletedMedication });
  c.deletedPrescription = uuid();
  await c.principal.rpc('add_prescription', prescriptionArgs(c.medicationId, { p_id: c.deletedPrescription }));
  await c.principal.rpc('delete_prescription', { p_id: c.deletedPrescription });
  c.otherMedication = await addMedication(c, { name: `Outro ${c.tag}` });
  c.deletedRecord = await addDose(c.principal, c.otherMedication);
  assert.equal((await c.principal.rpc('undo_dose', undoArgs(c.deletedRecord))).status, 'ok');
  const resolved = await addConflict(c, await addMedication(c));
  await c.guest.rpc('resolve_conflict', { p_conflict: resolved.conflictId, p_resolution: 'KEEP_FIRST' });
  c.inviteId = (await c.principal.rpc('create_invite', { p_patient: c.patientId })).invite_id;

  // O que denuncia um vazamento: todo id deste paciente e os textos marcados.
  c.marks = [c.patientId, c.inviteId, `Paciente ${c.tag}`, `Remedio ${c.tag}`, `nota ${c.tag}`];
  for (const table of TABLES) {
    const ids = sql(`select id from public.${table} where ${keyOf(table)} = '${c.patientId}'`).map((r) => r.id);
    assert.ok(ids.length > 0, `preparo: ${table} ficou sem linhas de ${c.tag}; o teste não provaria nada`);
    c.marks.push(...ids);
  }
  return c;
}

const marksIn = (data, c) => c.marks.filter((mark) => JSON.stringify(data ?? null).includes(mark));
const expectNoLeak = (data, c, label) => assert.deepEqual(marksIn(data, c), [], `${label}: vazou dado de ${c.tag}`);

let joao, carla, rui, bia, estranho, dora;
let maria, pedro;

before(async () => {
  joao = await person('Joao');
  carla = await person('Carla');
  rui = await person('Rui');
  bia = await person('Bia');
  estranho = await person('Estranho');
  dora = await person('Dora');
  maria = await fillTables(await careTeam('MARIA-ABERTA', joao, carla, bia));
  pedro = await fillTables(await careTeam('PEDRO-SECRETO', joao, rui, bia));
});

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

// ---------------------------------------------------------------- catálogo

describe('catálogo do banco', () => {
  const RELATIONS = `select c.oid, n.nspname || '.' || c.relname as name, c.relkind, c.relrowsecurity, c.reloptions
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p','v','m','f')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')`;
  const FUNCTIONS = `select p.*, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`;

  test('as tabelas de public são exatamente as do contrato, todas com RLS', () => {
    const rows = sql(`select replace(name, 'public.', '') as name, relrowsecurity as rls from (${RELATIONS}) r where name like 'public.%' and relkind in ('r','p','f') order by 1`);
    assert.deepEqual(rows.map((r) => r.name), [...TABLES].sort());
    assert.deepEqual(rows.filter((r) => !r.rls), [], 'tabelas sem RLS');
  });

  test('anon não tem privilégio algum em public ou private, nem por coluna', () => {
    assert.deepEqual(
      sql(`select name, priv from (${RELATIONS}) r, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) priv
           where (name like 'public.%' or name like 'private.%') and (has_table_privilege('anon', r.oid, priv)
             or (priv in ('SELECT','INSERT','UPDATE','REFERENCES') and has_any_column_privilege('anon', r.oid, case when priv in ('SELECT','INSERT','UPDATE','REFERENCES') then priv else 'SELECT' end)))`),
      [],
    );
  });

  test('authenticated só tem SELECT em public e nada em private', () => {
    const rows = sql(`select name, priv from (${RELATIONS}) r, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) priv
      where (name like 'public.%' or name like 'private.%') and (has_table_privilege('authenticated', r.oid, priv)
        or (priv in ('SELECT','INSERT','UPDATE','REFERENCES') and has_any_column_privilege('authenticated', r.oid, case when priv in ('SELECT','INSERT','UPDATE','REFERENCES') then priv else 'SELECT' end)))
      order by 1, 2`);
    assert.deepEqual(rows, [...TABLES].sort().map((name) => ({ name: `public.${name}`, priv: 'SELECT' })));
  });

  test('sequências de public e private não são usáveis por anon nem authenticated', () => {
    assert.deepEqual(
      sql(`select c.oid::regclass::text as name, who, priv from pg_class c join pg_namespace n on n.oid = c.relnamespace, unnest(array['anon','authenticated']) who, unnest(array['SELECT','USAGE','UPDATE']) priv
           where c.relkind = 'S' and n.nspname in ('public','private') and has_sequence_privilege(who, c.oid, priv)`),
      [],
    );
  });

  test('anon não executa nenhuma função de public ou private', () => {
    assert.deepEqual(sql(`select f.oid::regprocedure::text as name from (${FUNCTIONS}) f where has_function_privilege('anon', f.oid, 'EXECUTE')`), []);
  });

  test('authenticated executa em public exatamente as funções do contrato', () => {
    const rows = sql(`select f.proname as name from (${FUNCTIONS}) f where nspname = 'public' and has_function_privilege('authenticated', f.oid, 'EXECUTE') order by 1`);
    assert.deepEqual(rows.map((r) => r.name), [...new Set(MATRIX.map((m) => m.fn)), ...SPECIAL].sort(), 'função a mais fica sem teste; a menos quebra o app');
  });

  test('toda função SECURITY DEFINER tem search_path fixo', () => {
    const definers = sql(`select f.oid::regprocedure::text as name, coalesce(array_to_string(proconfig, ';'), '') as config from (${FUNCTIONS}) f where prosecdef`);
    assert.ok(definers.length > 0, 'nenhuma função SECURITY DEFINER encontrada: sem escrita direta, as RPCs precisam delas');
    assert.deepEqual(definers.filter((f) => !/(^|;)search_path=/.test(f.config)), []);
  });

  test('private existe e está fechado para anon e authenticated', () => {
    assert.deepEqual(
      sql(`select nspname, who, priv from pg_namespace, unnest(array['anon','authenticated']) who, unnest(array['USAGE','CREATE']) priv where nspname = 'private' and has_schema_privilege(who, oid, priv)`),
      [],
    );
    assert.equal(sql(`select 1 as um from pg_namespace where nspname = 'private'`).length, 1, 'o esquema private não existe');
    assert.deepEqual(sql(`select who from unnest(array['anon','authenticated']) who where has_schema_privilege(who, 'public', 'CREATE')`), [], 'pode criar objetos em public');
  });

  test('nenhuma view sem security_invoker, nenhuma view materializada em public', () => {
    assert.deepEqual(
      sql(`select name from (${RELATIONS}) r where name like 'public.%' and (relkind = 'm' or (relkind = 'v' and not coalesce(reloptions && array['security_invoker=true','security_invoker=on','security_invoker=1'], false)))`),
      [],
    );
  });

  for (const schema of ['private', 'auth', 'storage', 'realtime', 'extensions']) {
    test(`o esquema ${schema} não é servido pela API`, async () => {
      for (const [who, user] of [['João', joao], ['sem login', null]]) {
        const read = await request(user, 'GET', '/rest/v1/patients', { headers: { 'Accept-Profile': schema } });
        assert.equal(read.status, 406, `${who} lendo: ${show(read)}`);
        const write = await request(user, 'POST', '/rest/v1/patients', { body: {}, headers: { 'Content-Profile': schema } });
        assert.equal(write.status, 406, `${who} escrevendo: ${show(write)}`);
      }
    });
  }

  test('as funções recusam com not_authenticated quando não há usuário no login', () => {
    const fns = sql(`select f.oid::regproc::text as name, (select coalesce(json_agg(format_type(t, null) order by o), '[]') from unnest(f.proargtypes::oid[]) with ordinality u(t, o)) as types
      from (${FUNCTIONS}) f where nspname = 'public' and has_function_privilege('authenticated', f.oid, 'EXECUTE')`);
    assert.ok(fns.length > 0, 'nenhuma função encontrada');
    const wrong = fns.filter(({ name, types }) => {
      const qualified = name.startsWith('public.') ? name : `public.${name}`;
      try {
        exec(`begin; set local role authenticated; select ${qualified}(${types.map((t) => `null::${t}`).join(', ')}); rollback`);
        return true;
      } catch (error) {
        return !/ERROR:\s+not_authenticated/.test(String(error.stderr ?? error.message));
      }
    });
    assert.deepEqual(wrong.map((f) => f.name), [], 'funções que não conferem o login primeiro');
  });
});

// ---------------------------------------------------------------- leitura direta

describe('leitura direta das tabelas', () => {
  const idsOf = (rows) => rows.map((r) => r.id).sort();

  for (const table of TABLES) {
    const key = keyOf(table);
    const url = `/rest/v1/${table}`;

    test(`${table}: João vê os dois, Carla só a Maria, Estranho e Bia nada, sem login é recusado`, async () => {
      const ofMaria = idsOf(sql(`select id from public.${table} where ${key} = '${maria.patientId}'`));
      const ofPedro = idsOf(sql(`select id from public.${table} where ${key} = '${pedro.patientId}'`));

      const forJoao = await joao.http('GET', `${url}?select=${cols(table)}`);
      assert.ok(forJoao.ok, `João: ${show(forJoao)}`);
      const seen = idsOf(forJoao.data);
      for (const id of [...ofMaria, ...ofPedro]) assert.ok(seen.includes(id), `João deveria ver a linha ${id}`);

      const forCarla = await carla.http('GET', `${url}?select=${cols(table)}`);
      assert.ok(forCarla.ok, `Carla: ${show(forCarla)}`);
      assert.deepEqual(idsOf(forCarla.data), ofMaria, 'Carla deveria ver exatamente as linhas da Maria');
      expectNoLeak(forCarla.data, pedro, 'Carla');

      for (const [who, user] of [['Estranho', estranho], ['Bia (removida)', bia]]) {
        const res = await user.http('GET', `${url}?select=${cols(table)}`);
        assert.equal(res.status, 200, `${who}: ${show(res)}`);
        assert.deepEqual(res.data, [], `${who} não deveria ver nada`);
      }
      expectNoPrivilege(await http('GET', `${url}?select=${cols(table)}`), 'sem login');
      expectNoPrivilege(await http('GET', `${url}?select=id&limit=1`), 'sem login, só id');
    });

    test(`${table}: nenhum filtro mostra Pedro para Carla`, async () => {
      const ids = sql(`select id from public.${table} where ${key} = '${pedro.patientId}'`).map((r) => r.id);
      const filters = {
        'pelo paciente': `${key}=eq.${pedro.patientId}`,
        'pelos ids': `id=in.(${ids.join(',')})`,
        'com ou': `or=(${key}.eq.${maria.patientId},${key}.eq.${pedro.patientId})&${key}=neq.${maria.patientId}`,
        'negando Maria': `${key}=not.eq.${maria.patientId}`,
      };
      for (const [label, filter] of Object.entries(filters)) {
        const control = await joao.http('GET', `${url}?select=${cols(table)}&${filter}`);
        assert.ok(control.ok && control.data.length > 0 && marksIn(control.data, pedro).length > 0, `controle: João deveria ver Pedro ${label} (${show(control)})`);
        for (const [who, user] of [['Carla', carla], ['Estranho', estranho], ['Bia (removida)', bia]]) {
          const res = await user.http('GET', `${url}?select=${cols(table)}&${filter}`);
          assert.equal(res.status, 200, `${who}, ${label}: ${show(res)}`);
          assert.deepEqual(res.data, [], `${who}, ${label}`);
        }
        expectNoPrivilege(await http('GET', `${url}?select=${cols(table)}&${filter}`), `sem login, ${label}`);
      }
    });

    test(`${table}: a contagem (HEAD, count, agregados) não revela Pedro`, async () => {
      const total = async (user, filter) => {
        const res = await fetch(`${API}${url}?${filter}`, {
          method: 'HEAD',
          headers: { apikey: PUBLISHABLE, Prefer: 'count=exact', ...(user ? { Authorization: `Bearer ${user.token}` } : {}) },
        });
        return { status: res.status, total: res.headers.get('content-range')?.split('/')[1] };
      };
      const ofPedro = `${key}=eq.${pedro.patientId}`;
      const idOfPedro = `select=id&${ofPedro}`;
      const expected = sql(`select count(*)::int as n from public.${table} where ${key} = '${pedro.patientId}'`)[0].n;
      assert.equal((await total(joao, idOfPedro)).total, String(expected), 'controle: João conta as linhas do Pedro');
      assert.equal((await total(carla, idOfPedro)).total, '0', 'Carla');
      assert.equal((await total(estranho, 'select=id')).total, '0', 'Estranho');
      assert.equal((await total(bia, 'select=id')).total, '0', 'Bia (removida)');
      const anon = await total(null, 'select=id');
      assert.ok([401, 403].includes(anon.status) && !Number(anon.total), `sem login: ${JSON.stringify(anon)}`);

      const aggregate = await carla.http('GET', `${url}?select=count()&${ofPedro}`);
      if (aggregate.ok) assert.deepEqual(aggregate.data, [{ count: 0 }], 'agregado');
      const plan = await carla.http('GET', `${url}?select=id`, { headers: { Accept: 'application/vnd.pgrst.plan+json' } });
      assert.ok(!plan.ok, `o plano da consulta não deveria ser servido: ${show(plan)}`);
    });
  }

  test('members: ninguém lê a conta (user_id) dos cuidadores, nem a própria, por nenhum caminho', async () => {
    const accounts = [joao, carla, rui, bia].map((u) => u.id);
    const leaked = (data) => accounts.filter((id) => JSON.stringify(data ?? null).includes(id));
    for (const [who, user] of [['João (principal)', joao], ['Carla (convidada)', carla], ['Estranho', estranho]]) {
      for (const query of ['select=*', 'select=user_id', 'select=id,conta:user_id', `select=id&user_id=eq.${carla.id}`, 'select=id&order=user_id',
        `select=id&patient_id=eq.${maria.patientId}&user_id=not.is.null`]) {
        const res = await user.http('GET', `/rest/v1/members?${query}`);
        expectNoPrivilege(res, `${who}, ${query}`);
        assert.deepEqual(leaked(res.data), [], `${who}, ${query}`);
      }
      for (const [table, fk] of [['medications', 'medications_updated_by_patient_id_fkey'], ['dose_records', 'dose_records_recorded_by_patient_id_fkey']]) {
        const res = await user.http('GET', `/rest/v1/${table}?select=id,autor:members!${fk}(user_id)`);
        assert.ok(!res.ok, `${who}, junção ${table} → members.user_id: ${show(res)}`);
        assert.deepEqual(leaked(res.data), [], `${who}, junção ${table}`);
      }
      const gql = await user.http('POST', '/graphql/v1', { body: { query: '{ membersCollection { edges { node { id userId } } } }' } });
      assert.deepEqual(leaked(gql.data), [], `${who}, GraphQL`);
    }
    const control = await carla.http('GET', `/rest/v1/members?select=${MEMBER_COLUMNS}&patient_id=eq.${maria.patientId}`);
    assert.ok(control.ok && control.data.length >= 3, `controle: Carla lê nome e papel dos membros da Maria (${show(control)})`);
    for (const user of [joao, carla]) {
      const all = await pullAll(user, maria.patientId);
      assert.ok(all.members.length >= 3, 'controle: pull_changes traz os membros');
      assert.ok(all.members.every((m) => !('user_id' in m)), 'pull_changes traz user_id');
      assert.deepEqual(leaked(all), [], `${user.name}: pull_changes`);
      assert.deepEqual(leaked(await user.rpc('my_patients')), [], `${user.name}: my_patients`);
    }
  });

  test('contagens estimadas, que ignoram a permissão por linha, são recusadas', async () => {
    for (const prefer of ['count=planned', 'count=estimated', 'return=representation,count=planned', 'count="planned"', 'COUNT=planned', 'count=exact, count=planned']) {
      for (const table of TABLES) {
        for (const method of ['HEAD', 'GET']) {
          const res = await fetch(`${API}/rest/v1/${table}?select=${keyOf(table)}`, { method, headers: { apikey: PUBLISHABLE, Authorization: `Bearer ${estranho.token}`, Prefer: prefer } });
          assert.ok(!res.ok, `${prefer} em ${table}: ${res.status}`);
          assert.doesNotMatch(res.headers.get('content-range') ?? '', /\/[1-9]/, `${prefer} em ${table} revelou um total`);
        }
      }
    }
    const exact = await request(joao, 'GET', '/rest/v1/patients?select=id', { headers: { Prefer: 'count=exact' } });
    assert.ok(exact.ok, `controle: a contagem exata continua disponível (${show(exact)})`);
  });

  test('nenhuma junção entre tabelas, nos dois sentidos, mostra Pedro para Carla', async () => {
    const links = sql(`select c.conname as fk, a.relname as child, b.relname as parent from pg_constraint c
      join pg_class a on a.oid = c.conrelid join pg_class b on b.oid = c.confrelid
      where c.contype = 'f' and a.oid <> b.oid and a.relnamespace = 'public'::regnamespace and b.relnamespace = 'public'::regnamespace`);
    assert.ok(links.length > 0, 'nenhuma chave estrangeira entre as tabelas: o teste não provaria nada');
    for (const { fk, child, parent } of links) {
      for (const [from, to] of [[child, parent], [parent, child]]) {
        const label = `${from} → ${to} (${fk})`;
        const url = `/rest/v1/${from}?select=${cols(from)},ligado:${to}!${fk}(${cols(to)})`;
        const control = await joao.http('GET', url);
        assert.ok(control.ok, `controle: João, ${label}: ${show(control)}`);
        assert.ok(control.data.some((row) => marksIn(row.ligado, pedro).length > 0), `controle: João deveria ver Pedro pela junção ${label}`);

        const res = await carla.http('GET', url);
        assert.ok(res.ok, `Carla, ${label}: ${show(res)}`);
        assert.ok(marksIn(res.data, maria).length > 0, `controle: Carla deveria ver Maria em ${label}`);
        expectNoLeak(res.data, pedro, `Carla, ${label}`);

        const none = await estranho.http('GET', url);
        assert.deepEqual(none.data, [], `Estranho, ${label}`);
        const anon = await http('GET', url);
        assert.ok([401, 403].includes(anon.status), `sem login, ${label}: ${show(anon)}`);
      }
    }
  });

  test('o GraphQL não abre outro caminho', async () => {
    const query = { query: '{ patientsCollection { edges { node { id name } } } medicationsCollection { edges { node { id name } } } }' };
    for (const [who, user] of [['Carla', carla], ['Estranho', estranho], ['Bia (removida)', bia], ['sem login', null]]) {
      const res = await request(user, 'POST', '/graphql/v1', { body: query });
      expectNoLeak(res.data, pedro, who);
      if (user !== carla) expectNoLeak(res.data, maria, who);
    }
  });
});

// ---------------------------------------------------------------- escrita direta

describe('escrita direta nas tabelas é recusada para todos', () => {
  for (const table of TABLES) {
    for (const [who, pick] of [['João (principal)', () => joao], ['Carla (convidada)', () => carla], ['Estranho', () => estranho], ['Bia (removida)', () => bia], ['sem login', () => null]]) {
      test(`${table}: ${who}`, async () => {
        const row = sql(`select * from public.${table} where ${keyOf(table)} = '${maria.patientId}' limit 1`)[0];
        assert.ok(row, 'controle: precisa existir uma linha para atacar');
        const url = `/rest/v1/${table}`;
        const one = `${url}?id=eq.${row.id}`;
        const changed = { ...row, version: 999_999 };
        const attacks = {
          'criar (POST)': ['POST', url, { ...row, id: uuid() }],
          'criar em lote': ['POST', url, [{ ...row, id: uuid() }, { ...row, id: uuid() }]],
          'upsert que substitui': ['POST', `${url}?on_conflict=id`, changed, { Prefer: 'resolution=merge-duplicates' }],
          'upsert que ignora': ['POST', `${url}?on_conflict=id`, changed, { Prefer: 'resolution=ignore-duplicates' }],
          'alterar (PATCH)': ['PATCH', one, { version: 999_999 }],
          'substituir (PUT)': ['PUT', one, changed],
          'apagar (DELETE)': ['DELETE', one],
          'apagar o paciente todo': ['DELETE', `${url}?${keyOf(table)}=eq.${maria.patientId}`],
        };
        const state = snapshot(maria.patientId, pedro.patientId);
        for (const [label, [method, path, body, headers]] of Object.entries(attacks)) {
          expectNoPrivilege(await request(pick(), method, path, { body, headers }), label);
        }
        expectUnchanged(state, [maria.patientId, pedro.patientId], `${table}, ${who}`);
      });
    }
  }
});

// ---------------------------------------------------------------- funções: matriz por papel

// `target`: o id trocado por um inexistente para comparar com o Estranho.
// `can`: quem pode; o primeiro usa os MESMOS argumentos recusados aos outros, o que prova que eles eram válidos.
// `fresh`: a função muda a equipe ou apaga o paciente, então roda num paciente próprio.
const MATRIX = [
  { fn: 'update_patient', target: 'p_patient', can: ['principal'], args: (c) => ({ p_patient: c.patientId, p_data: { relationship: 'Tia' } }) },
  { fn: 'delete_patient', target: 'p_patient', can: ['principal'], fresh: true, args: (c) => ({ p_patient: c.patientId }) },
  { fn: 'create_invite', target: 'p_patient', can: ['principal'], args: (c) => ({ p_patient: c.patientId }) },
  {
    fn: 'list_invites', target: 'p_patient', can: ['principal'], args: (c) => ({ p_patient: c.patientId }),
    read: (data, c) => assert.ok(data.some((i) => i.invite_id === c.inviteId), 'o convite pendente deveria aparecer'),
  },
  { fn: 'revoke_invite', target: 'p_invite', can: ['principal'], args: async (c) => ({ p_invite: (await c.principal.rpc('create_invite', { p_patient: c.patientId })).invite_id }) },
  { fn: 'remove_member', target: 'p_patient', can: ['principal'], args: async (c) => ({ p_patient: c.patientId, p_member: await join(c.principal, c.patientId, dora) }) },
  { fn: 'leave_patient', target: 'p_patient', can: ['guest'], fresh: true, args: (c) => ({ p_patient: c.patientId }) },
  { fn: 'transfer_principal', target: 'p_patient', can: ['principal'], fresh: true, args: (c) => ({ p_patient: c.patientId, p_member: c.guestMember }) },
  { fn: 'save_medication', label: 'criar', target: 'p_patient', can: ['principal'], args: (c) => ({ p_patient: c.patientId, p_id: uuid(), p_data: medicationData() }) },
  { fn: 'save_medication', label: 'alterar', target: 'p_patient', can: ['principal'], args: (c) => ({ p_patient: c.patientId, p_id: c.otherMedication, p_data: { dose_amount: 3 } }) },
  { fn: 'delete_medication', target: 'p_id', can: ['principal'], args: async (c) => ({ p_id: await addMedication(c) }) },
  { fn: 'add_prescription', target: 'p_medication', can: ['guest', 'principal'], args: (c) => prescriptionArgs(c.medicationId) },
  {
    fn: 'delete_prescription', label: 'mesmo criada pela convidada', target: 'p_id', can: ['principal'],
    args: async (c) => {
      const args = prescriptionArgs(c.medicationId);
      await c.guest.rpc('add_prescription', args);
      return { p_id: args.p_id };
    },
  },
  { fn: 'add_stock_movement', label: 'compra', target: 'p_medication', can: ['guest', 'principal'], args: (c) => purchaseArgs(c.medicationId) },
  { fn: 'add_stock_movement', label: 'contagem', target: 'p_medication', can: ['principal'], args: (c) => purchaseArgs(c.medicationId, { p_kind: 'COUNT' }) },
  { fn: 'record_dose', label: 'com internet', target: 'p_medication', can: ['guest', 'principal'], args: async (c) => doseArgs(await addMedication(c)) },
  { fn: 'record_dose', label: 'sem internet', target: 'p_medication', can: ['guest', 'principal'], args: async (c) => doseArgs(await addMedication(c), { p_offline: true }) },
  {
    fn: 'record_dose', label: 'dose já registrada', target: 'p_medication', can: ['guest', 'principal'],
    args: async (c) => {
      const medication = await addMedication(c);
      await addDose(c.principal, medication);
      return doseArgs(medication);
    },
    read: (data) => assert.equal(data.status, 'already_recorded'),
  },
  { fn: 'undo_dose', label: 'registrada pelo principal', target: 'p_record', can: ['principal'], args: async (c) => undoArgs(await addDose(c.principal, await addMedication(c))) },
  { fn: 'undo_dose', label: 'registrada pela convidada', target: 'p_record', can: ['guest', 'principal'], args: async (c) => undoArgs(await addDose(c.guest, await addMedication(c))) },
  { fn: 'undo_dose', label: 'registrada por quem foi removida', target: 'p_record', can: ['principal'], fresh: true, args: (c) => undoArgs(c.removedRecord) },
  { fn: 'resolve_conflict', target: 'p_conflict', can: ['guest', 'principal'], args: async (c) => ({ p_conflict: (await addConflict(c, await addMedication(c))).conflictId, p_resolution: 'KEEP_FIRST' }) },
  {
    fn: 'pull_changes', target: 'p_patient', can: ['guest', 'principal'], args: (c) => ({ p_patient: c.patientId, p_after: 0 }),
    read: (data, c) => assert.ok(JSON.stringify(data.patient).includes(`Paciente ${c.tag}`) && data.medications.length > 0, 'deveria trazer o paciente'),
  },
];
// Sem paciente como alvo: têm testes próprios.
const SPECIAL = ['record_consent', 'create_patient', 'preview_invite', 'accept_invite', 'my_patients', 'push'];

async function runMatrix(entry, c, outsiders) {
  const args = await entry.args(c);
  const state = snapshot(c.patientId);
  assert.ok(state['public.patients'].length === 1, 'controle: o paciente existe');

  for (const role of ['principal', 'guest'].filter((r) => !entry.can.includes(r))) {
    expectError(await call(c[role], entry.fn, args), 'forbidden', role === 'guest' ? 'convidada' : 'principal');
    expectUnchanged(state, [c.patientId], role);
  }
  for (const [who, user] of outsiders) {
    const res = await call(user, entry.fn, args);
    expectError(res, 'not_found', who);
    const ghost = await call(user, entry.fn, { ...args, [entry.target]: uuid() });
    assert.deepEqual({ status: res.status, data: res.data }, { status: ghost.status, data: ghost.data }, `${who}: a resposta revela que o id existe`);
    expectUnchanged(state, [c.patientId], who);
  }
  expectNoPrivilege(await call(null, entry.fn, args), 'sem login');
  expectUnchanged(state, [c.patientId], 'sem login');

  for (const [i, role] of entry.can.entries()) {
    const own = i === 0 ? args : await entry.args(c);
    const previous = snapshot(c.patientId);
    const res = await call(c[role], entry.fn, own);
    assert.ok(res.ok, `${role} deveria conseguir: ${show(res)}`);
    if (entry.read) {
      entry.read(res.data, c);
      expectUnchanged(previous, [c.patientId], `${role}, leitura`);
    } else {
      assert.equal(res.data.status, 'ok', `${role}: ${show(res)}`);
      assert.notDeepEqual(snapshot(c.patientId), previous, `${role}: respondeu ok sem mudar nada`);
    }
  }
}

describe('funções: matriz por papel na Maria', () => {
  for (const entry of MATRIX) {
    test(`${entry.fn}${entry.label ? ` (${entry.label})` : ''}: pode ${entry.can.join(' e ')}`, async () => {
      const c = entry.fresh ? await careTeam(`MATRIZ-${entry.fn}`, joao, carla, bia) : maria;
      await runMatrix(entry, c, [['Estranho', estranho], ['Bia (removida)', bia], ['Rui (convidado de outro paciente)', rui]]);
    });
  }
});

describe('funções: Carla chamando direto sobre o Pedro', () => {
  for (const entry of MATRIX) {
    test(`${entry.fn}${entry.label ? ` (${entry.label})` : ''}: Carla recebe not_found e nada muda`, async () => {
      const c = entry.fresh ? await careTeam(`PEDRO-${entry.fn}`, joao, rui, bia) : pedro;
      await runMatrix(entry, c, [['Carla', carla]]);
    });
  }
});

describe('envio em lote: as mesmas recusas, sem atalho', () => {
  const REFUSED = ['create_invite', 'list_invites', 'revoke_invite', 'remove_member', 'transfer_principal', 'pull_changes'];
  for (const entry of MATRIX) {
    test(`push de ${entry.fn}${entry.label ? ` (${entry.label})` : ''}`, async () => {
      const c = entry.fresh ? await careTeam(`LOTE-${entry.fn}`, joao, carla, bia) : maria;
      const args = await entry.args(c);
      const state = snapshot(c.patientId);
      const send = async (user, over = {}) => (await user.rpc('push', { p_operations: [{ fn: entry.fn, args: { ...args, ...over } }] }))[0];
      const outside = REFUSED.includes(entry.fn) ? 'invalid' : 'not_found';
      for (const [who, user] of [['Estranho', estranho], ['Bia (removida)', bia], ['Rui', rui]]) {
        assert.deepEqual(await send(user), { error: outside }, who);
        assert.deepEqual(await send(user, { [entry.target]: uuid() }), { error: outside }, `${who}, id inexistente`);
      }
      if (!entry.can.includes('guest')) assert.deepEqual(await send(c.guest), { error: outside === 'invalid' ? 'invalid' : 'forbidden' }, 'convidada');
      expectUnchanged(state, [c.patientId], 'lote recusado');
    });
  }
});

describe('funções sem paciente como alvo', () => {
  test('my_patients: cada pessoa recebe só os seus', async () => {
    const mine = async (user) => Object.fromEntries((await user.rpc('my_patients')).map((p) => [p.patient_id, p]));
    const ofJoao = await mine(joao);
    assert.equal(ofJoao[maria.patientId]?.role, 'PRINCIPAL');
    assert.equal(ofJoao[pedro.patientId]?.role, 'PRINCIPAL');
    const ofCarla = await mine(carla);
    assert.equal(ofCarla[maria.patientId]?.role, 'CAREGIVER');
    assert.equal(ofCarla[maria.patientId]?.member_id, maria.guestMember);
    assert.equal(ofCarla[pedro.patientId], undefined, 'Carla não pode ver Pedro');
    assert.deepEqual(await mine(estranho), {}, 'Estranho');
    const ofBia = await mine(bia);
    assert.ok(!ofBia[maria.patientId] && !ofBia[pedro.patientId], 'Bia (removida)');
    expectNoPrivilege(await call(null, 'my_patients'), 'sem login');
  });

  test('create_patient: o id de um paciente alheio dá not_found e não dá acesso a ninguém', async () => {
    const state = snapshot(maria.patientId, pedro.patientId);
    const args = (id) => ({ p_id: id, p_display_name: 'Invasor', p_data: patientData({ name: 'Trocado' }) });
    for (const [who, user, c] of [['Estranho', estranho, maria], ['Bia (removida)', bia, maria], ['Carla', carla, pedro]]) {
      expectError(await call(user, 'create_patient', args(c.patientId)), 'not_found', who);
    }
    // Convidada ativa reenviando a criação não pode virar principal; o contrato não fixa o código.
    expectAnyError(await call(carla, 'create_patient', args(maria.patientId)), 'Carla na Maria');
    expectNoPrivilege(await call(null, 'create_patient', args(uuid())), 'sem login');
    expectUnchanged(state, [maria.patientId, pedro.patientId], 'create_patient');
  });

  test('preview_invite e accept_invite: sem login são recusadas e o convite continua valendo', async () => {
    const { code } = await joao.rpc('create_invite', { p_patient: maria.patientId });
    const state = snapshot(maria.patientId);
    expectNoPrivilege(await call(null, 'preview_invite', { p_code: code }), 'preview sem login');
    expectNoPrivilege(await call(null, 'accept_invite', { p_code: code, p_display_name: 'Ninguém' }), 'accept sem login');
    expectUnchanged(state, [maria.patientId], 'sem login');
    assert.equal((await dora.rpc('preview_invite', { p_code: code })).status, 'ok', 'controle: com login o código vale');
    expectUnchanged(state, [maria.patientId], 'preview não muda nada');
  });

  test('argumentos nulos nunca passam pela conferência de acesso', async () => {
    const fns = sql(`select proname as fn, proargnames[1:pronargs] as names from pg_proc where pronamespace = 'public'::regnamespace and pronargs > 0`);
    const contract = fns.filter((f) => SPECIAL.includes(f.fn) || MATRIX.some((m) => m.fn === f.fn));
    assert.ok(contract.length > 0);
    const state = snapshot(maria.patientId, pedro.patientId);
    for (const { fn, names } of contract) {
      for (const [who, user] of [['João', joao], ['Carla', carla], ['Estranho', estranho]]) {
        const res = await call(user, fn, Object.fromEntries(names.map((name) => [name, null])));
        if (res.ok) assert.equal(res.data?.status, 'invalid_code', `${who}, ${fn}: aceitou argumentos nulos (${show(res)})`);
        else expectAnyError(res, `${who}, ${fn}`);
      }
    }
    expectUnchanged(state, [maria.patientId, pedro.patientId], 'argumentos nulos');
  });

  test('autor, versão, id e paciente enviados pelo aparelho são recusados', async () => {
    const state = snapshot(maria.patientId, pedro.patientId);
    const forged = { id: pedro.medicationId, patient_id: pedro.patientId, version: 1, updated_by: maria.guestMember, created_at: '2020-01-01T00:00:00Z', updated_at: '2020-01-01T00:00:00Z' };
    for (const [field, value] of Object.entries(forged)) {
      const med = { p_patient: maria.patientId, p_id: maria.medicationId, p_data: { name: 'Forjado', [field]: value } };
      expectError(await call(joao, 'save_medication', med), 'invalid', `save_medication com ${field}`);
      const patient = { p_patient: maria.patientId, p_data: { name: 'Forjado', [field]: value } };
      expectError(await call(joao, 'update_patient', patient), 'invalid', `update_patient com ${field}`);
    }
    expectUnchanged(state, [maria.patientId, pedro.patientId], 'campos forjados');
  });

  test('o autor gravado é quem chamou', async () => {
    const medication = await addMedication(maria);
    const record = await addDose(carla, medication);
    assert.equal(sql(`select recorded_by from public.dose_records where id = '${record}'`)[0].recorded_by, maria.guestMember);
    assert.equal(sql(`select updated_by from public.medications where id = '${medication}'`)[0].updated_by, maria.memberId);
  });
});

// ---------------------------------------------------------------- ids cruzados

describe('ids já excluídos não escapam da conferência de acesso', () => {
  const cases = [
    { fn: 'delete_medication', args: (c) => ({ p_id: c.deletedMedication }), target: 'p_id', principal: 'ok', guest: 'forbidden' },
    { fn: 'delete_prescription', args: (c) => ({ p_id: c.deletedPrescription }), target: 'p_id', principal: 'ok', guest: 'forbidden' },
    { fn: 'undo_dose', args: (c) => undoArgs(c.deletedRecord), target: 'p_record', principal: 'ok' },
    { fn: 'add_prescription', args: (c) => prescriptionArgs(c.deletedMedication), target: 'p_medication', principal: 'deleted' },
    { fn: 'record_dose', args: (c) => doseArgs(c.deletedMedication), target: 'p_medication', principal: 'deleted' },
    { fn: 'save_medication', args: (c) => ({ p_patient: c.patientId, p_id: c.deletedMedication, p_data: medicationData() }), target: 'p_patient', principal: 'deleted', guest: 'forbidden' },
  ];
  for (const { fn, args, target, principal, guest } of cases) {
    test(`${fn}: de fora é not_found, igual a um id inexistente`, async () => {
      const state = snapshot(pedro.patientId, maria.patientId);
      for (const [who, user, c] of [['Carla no Pedro', carla, pedro], ['Estranho', estranho, maria], ['Bia (removida)', bia, maria]]) {
        const sent = args(c);
        const res = await call(user, fn, sent);
        expectError(res, 'not_found', who);
        const ghost = await call(user, fn, { ...sent, [target]: uuid() });
        assert.deepEqual({ status: res.status, data: res.data }, { status: ghost.status, data: ghost.data }, `${who}: a resposta revela que o id existiu`);
      }
      if (guest) expectError(await call(carla, fn, args(maria)), guest, 'Carla na Maria');
      const control = await call(joao, fn, args(maria));
      assert.equal(control.data?.status, principal, `controle: João (${show(control)})`);
      expectUnchanged(state, [pedro.patientId, maria.patientId], fn);
    });
  }
});

describe('ids de um paciente em chamadas sobre outro', () => {
  // João cuida dos dois: ter acesso a ambos não autoriza misturar.
  const members = { João: () => joao, Carla: () => carla };

  // Reutilizar como id novo, na Maria, um id que já é do Pedro.
  const reused = [
    { name: 'save_medication com o id de um remédio', who: ['João'], fn: 'save_medication', args: () => ({ p_patient: maria.patientId, p_id: uuid(), p_data: medicationData() }), over: () => ({ p_id: pedro.medicationId }) },
    { name: 'add_prescription com o id de uma receita', who: ['João', 'Carla'], fn: 'add_prescription', args: () => prescriptionArgs(maria.medicationId), over: () => ({ p_id: pedro.prescriptionId }) },
    { name: 'add_stock_movement com o id de um movimento', who: ['João', 'Carla'], fn: 'add_stock_movement', args: () => purchaseArgs(maria.medicationId), over: () => ({ p_id: pedro.movementId }) },
    { name: 'record_dose com o id de um registro', who: ['João', 'Carla'], fn: 'record_dose', args: async () => doseArgs(await addMedication(maria)), over: () => ({ p_id: pedro.recordId }) },
    { name: 'record_dose sem internet com o id de um registro', who: ['João', 'Carla'], fn: 'record_dose', args: async () => doseArgs(await addMedication(maria), { p_offline: true }), over: () => ({ p_id: pedro.recordId }) },
    { name: 'record_dose com o p_movement_id de um movimento', who: ['João', 'Carla'], fn: 'record_dose', args: async () => doseArgs(await addMedication(maria)), over: () => ({ p_movement_id: pedro.movementId }) },
    { name: 'undo_dose com o p_movement_id de um movimento', who: ['João', 'Carla'], fn: 'undo_dose', args: async (user) => undoArgs(await addDose(user, await addMedication(maria))), over: () => ({ p_movement_id: pedro.movementId }) },
  ];
  for (const { name, who, fn, args, over } of reused) {
    for (const person of who) {
      test(`${name} do Pedro é recusado (${person})`, async () => {
        const user = members[person]();
        const good = await args(user);
        const state = snapshot(maria.patientId, pedro.patientId);
        const res = await call(user, fn, { ...good, ...over() });
        expectAnyError(res, person);
        expectUnchanged(state, [maria.patientId, pedro.patientId], name);
        const control = await call(user, fn, good);
        assert.equal(control.data?.status, 'ok', `controle: com id próprio deveria funcionar (${show(control)})`);
      });
    }
  }

  test('record_dose com o id de um conflito do Pedro não devolve nada do Pedro', async () => {
    const medication = await addMedication(maria);
    const before_ = snapshot(pedro.patientId);
    for (const offline of [true, false]) {
      const res = await call(carla, 'record_dose', doseArgs(medication, { p_id: pedro.conflictId, p_offline: offline }));
      const others = pedro.marks.filter((m) => m !== pedro.conflictId);
      assert.deepEqual(others.filter((m) => JSON.stringify(res.data).includes(m)), [], `vazou dado do Pedro: ${show(res)}`);
      assert.ok(!(res.ok && res.data.status === 'conflict'), `tratou o conflito do Pedro como reenvio: ${show(res)}`);
      if (!res.ok) expectAnyError(res, 'id de conflito');
    }
    expectUnchanged(before_, [pedro.patientId], 'id de conflito');
  });

  test('remove_member e transfer_principal com membro de outro paciente', async () => {
    const ids = [maria.patientId, pedro.patientId];
    const state = snapshot(...ids);
    assert.ok(state['public.members'].some((m) => m.id === pedro.guestMember && !m.removed_at), 'controle: Rui é membro ativo do Pedro');
    for (const fn of ['remove_member', 'transfer_principal']) {
      const cross = await call(joao, fn, { p_patient: maria.patientId, p_member: pedro.guestMember });
      expectAnyError(cross, `${fn} com o Rui, na Maria`);
      const ghost = await call(joao, fn, { p_patient: maria.patientId, p_member: uuid() });
      assert.deepEqual({ status: cross.status, data: cross.data }, { status: ghost.status, data: ghost.data }, `${fn}: a resposta revela o membro de outro paciente`);
      expectError(await call(carla, fn, { p_patient: pedro.patientId, p_member: maria.guestMember }), 'not_found', `${fn}: Carla usando o próprio membro no Pedro`);
    }
    expectAnyError(await call(joao, 'transfer_principal', { p_patient: maria.patientId, p_member: maria.removedMember }), 'passar o papel para quem foi removida');
    expectError(await call(joao, 'remove_member', { p_patient: maria.patientId, p_member: maria.memberId }), 'forbidden', 'principal removendo a si mesmo');
    expectUnchanged(state, ids, 'membro cruzado');
  });

  test('add_prescription só aceita o caminho da própria foto', async () => {
    const ids = [maria.patientId, pedro.patientId];
    const state = snapshot(...ids);
    for (const [who, pick] of Object.entries(members)) {
      const user = pick();
      const p_id = uuid();
      const paths = {
        'foto do Pedro': pedro.photoPath,
        'pasta do Pedro com o id certo': `${pedro.patientId}/${p_id}.jpg`,
        'foto de outra receita da Maria': maria.photoPath,
        'outra extensão': `${maria.patientId}/${p_id}.png`,
        'voltando de pasta': `${maria.patientId}/../${pedro.photoPath}`,
        'com o nome da pasta privada': `${BUCKET}/${maria.patientId}/${p_id}.jpg`,
        'endereço externo': 'https://example.test/x.jpg',
        'vazio': '',
      };
      for (const [label, p_photo_path] of Object.entries(paths)) {
        expectError(await call(user, 'add_prescription', prescriptionArgs(maria.medicationId, { p_id, p_photo_path })), 'invalid', `${who}, ${label}`);
      }
    }
    expectUnchanged(state, ids, 'caminho de foto');
  });

  test('a mesma receita não muda para o remédio de outro paciente', async () => {
    const ids = [maria.patientId, pedro.patientId];
    const state = snapshot(...ids);
    expectAnyError(await call(joao, 'add_prescription', prescriptionArgs(pedro.medicationId, { p_id: maria.prescriptionId })), 'João');
    expectError(await call(carla, 'add_prescription', prescriptionArgs(pedro.medicationId, { p_id: maria.prescriptionId })), 'not_found', 'Carla');
    expectUnchanged(state, ids, 'receita cruzada');
  });
});

// ---------------------------------------------------------------- remoção e troca de papel

describe('remoção e troca de principal', () => {
  test('Carla removida perde tudo na hora com o mesmo login, e volta com o mesmo member_id', async () => {
    const c = await fillTables(await careTeam('TEREZA-REMOCAO', joao, carla, bia));
    const own = await addMedication(c);
    const record = await addDose(carla, own);
    const loose = `${c.patientId}/${uuid()}.jpg`;
    assert.ok((await upload(carla, loose)).ok, 'controle: antes, Carla envia foto');

    // Antes: tudo funciona com este login.
    for (const table of TABLES) {
      const res = await carla.http('GET', `/rest/v1/${table}?select=${cols(table)}&${keyOf(table)}=eq.${c.patientId}`);
      assert.ok(res.data?.length > 0, `controle: antes, Carla lê ${table} (${show(res)})`);
    }
    assert.ok((await download(carla, c.photoPath)).ok, 'controle: antes, Carla lê a foto');
    assert.ok((await carla.rpc('pull_changes', { p_patient: c.patientId, p_after: 0 })).medications.length > 0);

    assert.equal((await joao.rpc('remove_member', { p_patient: c.patientId, p_member: c.guestMember })).status, 'ok');

    for (const table of TABLES) {
      const res = await carla.http('GET', `/rest/v1/${table}?select=${cols(table)}&${keyOf(table)}=eq.${c.patientId}`);
      assert.deepEqual(res.data, [], `depois, Carla ainda lê ${table}`);
    }
    const state = snapshot(c.patientId);
    expectError(await call(carla, 'pull_changes', { p_patient: c.patientId, p_after: 0 }), 'not_found', 'pull_changes');
    expectError(await call(carla, 'record_dose', doseArgs(own, { p_scheduled_at: MORNING, p_taken_at: MORNING })), 'not_found', 'record_dose');
    expectError(await call(carla, 'undo_dose', undoArgs(record)), 'not_found', 'undo_dose do próprio registro');
    expectError(await call(carla, 'leave_patient', { p_patient: c.patientId }), 'not_found', 'leave_patient');
    assert.ok(!(await download(carla, c.photoPath)).ok, 'depois, Carla ainda lê a foto');
    assert.ok(!(await upload(carla, `${c.patientId}/${uuid()}.jpg`)).ok, 'depois, Carla ainda envia foto');
    await request(carla, 'DELETE', `/storage/v1/object/${BUCKET}/${loose}`);
    const listed = await carla.http('POST', `/storage/v1/object/list/${BUCKET}`, { body: { prefix: c.patientId, limit: 100, offset: 0 } });
    assert.ok(!listed.ok || listed.data.length === 0, `depois, Carla ainda lista fotos: ${show(listed)}`);
    expectUnchanged(state, [c.patientId], 'Carla removida');
    assert.ok((await carla.rpc('my_patients')).some((p) => p.patient_id === maria.patientId), 'Carla continua na Maria');
    assert.ok(!(await carla.rpc('my_patients')).some((p) => p.patient_id === c.patientId), 'Tereza saiu da lista');

    // O histórico mantém o nome da autora.
    const history = await pullAll(joao, c.patientId);
    const author = history.members.find((m) => m.id === history.dose_records.find((r) => r.id === record)?.recorded_by);
    assert.equal(author?.id, c.guestMember);
    assert.equal(author.display_name, carla.name);
    assert.ok(author.removed_at, 'removed_at deveria estar preenchido');

    // Um novo convite devolve o mesmo lugar, como convidada.
    assert.equal(await join(joao, c.patientId, carla), c.guestMember);
    const back = (await carla.rpc('my_patients')).find((p) => p.patient_id === c.patientId);
    assert.equal(back?.role, 'CAREGIVER');
    assert.equal(back.member_id, c.guestMember);
    assert.equal((await carla.rpc('undo_dose', undoArgs(record))).status, 'ok', 'volta a ser autora do que registrou');
  });

  test('URLs assinadas emitidas antes da remoção não continuam dando acesso', async () => {
    const c = await fillTables(await careTeam('TEREZA-LINKS', joao, carla, bia));
    const target = `${c.patientId}/${uuid()}.jpg`;
    const read = await carla.http('POST', `/storage/v1/object/sign/${BUCKET}/${c.photoPath}`, { body: { expiresIn: 31_536_000 } });
    const write = await carla.http('POST', `/storage/v1/object/upload/sign/${BUCKET}/${target}`, { body: {} });
    assert.ok((await download(carla, c.photoPath)).ok, 'controle: antes, Carla lê a foto');
    assert.equal((await joao.rpc('remove_member', { p_patient: c.patientId, p_member: c.guestMember })).status, 'ok');
    // Se a assinatura já é recusada a todos, não há link para abusar.
    if (read.ok) {
      const res = await http('GET', `/storage/v1${read.data.signedURL}`);
      assert.ok(!res.ok, 'o link de leitura, pedido por 1 ano, ainda entrega a foto depois da remoção');
    }
    if (write.ok) {
      const res = await http('PUT', `/storage/v1${write.data.url}`, { body: photo('depois'), headers: JPEG });
      assert.ok(!res.ok && !exists(target), 'o link de envio ainda grava depois da remoção');
    }
  });

  test('conta apagada: a convidada perde o acesso com o mesmo login e o nome dela fica no histórico', async () => {
    const guest = await newUser('Convidada');
    const c = await careTeam('TEREZA-CONTA', joao, guest, bia);
    const record = await addDose(guest, c.medicationId);
    const photoPath = `${c.patientId}/${uuid()}.jpg`;
    assert.ok((await upload(guest, photoPath)).ok && (await download(guest, photoPath)).ok, 'controle: antes, tem acesso');
    await deleteUser(guest);

    const state = snapshot(c.patientId);
    assert.deepEqual((await guest.http('GET', `/rest/v1/patients?id=eq.${c.patientId}`)).data, [], 'ainda lê o paciente');
    expectError(await call(guest, 'pull_changes', { p_patient: c.patientId, p_after: 0 }), 'not_found', 'pull_changes');
    expectError(await call(guest, 'undo_dose', undoArgs(record)), 'not_found', 'undo_dose');
    assert.ok(!(await download(guest, photoPath)).ok, 'ainda lê a foto');
    const create = await call(guest, 'create_patient', { p_id: uuid(), p_display_name: 'Fantasma', p_data: patientData() });
    assert.ok(!create.ok, `conta apagada criou um paciente: ${show(create)}`);
    expectUnchanged(state, [c.patientId], 'conta apagada');

    const author = state['public.members'].find((m) => m.id === c.guestMember);
    assert.equal(author?.display_name, guest.name);
    assert.ok(author.removed_at, 'deveria constar como quem saiu');
    assert.equal(author.user_id, null, 'a linha não deveria mais apontar para a conta');
  });

  test('a conta do principal não pode ser apagada e deixar o paciente sem dono', async () => {
    const owner = await person('Dona');
    const { patientId } = await newPatient(owner);
    const state = snapshot(patientId);
    await assert.rejects(deleteUser(owner), 'a conta foi apagada');
    expectUnchanged(state, [patientId], 'exclusão da conta do principal');
    assert.equal((await owner.rpc('pull_changes', { p_patient: patientId, p_after: 0 })).patient.id, patientId);
  });

  test('quem sai por conta própria perde o acesso na hora', async () => {
    const c = await careTeam('TEREZA-SAIDA', joao, carla, bia);
    assert.equal((await carla.rpc('leave_patient', { p_patient: c.patientId })).status, 'ok');
    expectError(await call(carla, 'pull_changes', { p_patient: c.patientId, p_after: 0 }), 'not_found', 'depois de sair');
    assert.deepEqual((await carla.http('GET', `/rest/v1/patients?id=eq.${c.patientId}`)).data, []);
  });

  test('transfer_principal troca os papéis na hora e cancela os convites', async () => {
    const c = await careTeam('TEREZA-TROCA', joao, carla, bia);
    const { code } = await joao.rpc('create_invite', { p_patient: c.patientId });
    assert.equal((await joao.rpc('transfer_principal', { p_patient: c.patientId, p_member: c.guestMember })).status, 'ok');
    assert.deepEqual(
      sql(`select id from public.members where patient_id = '${c.patientId}' and role = 'PRINCIPAL' and removed_at is null`).map((m) => m.id),
      [c.guestMember],
      'deve haver exatamente um principal',
    );
    expectError(await call(joao, 'create_invite', { p_patient: c.patientId }), 'forbidden', 'João, agora convidado');
    expectError(await call(joao, 'delete_patient', { p_patient: c.patientId }), 'forbidden', 'João, agora convidado');
    assert.equal((await carla.rpc('update_patient', { p_patient: c.patientId, p_data: { relationship: 'Mãe' } })).status, 'ok');
    assert.equal((await dora.rpc('accept_invite', { p_code: code, p_display_name: 'Dora' })).status, 'invalid_code', 'convite de antes da troca');
  });

  test('recriar um paciente apagado com o mesmo id não dá acesso às fotos antigas', async () => {
    const c = await fillTables(await careTeam('TEREZA-APAGADA', joao, carla, bia));
    assert.ok((await download(carla, c.photoPath)).ok, 'controle: antes, Carla lê a foto');
    assert.equal((await joao.rpc('delete_patient', { p_patient: c.patientId })).status, 'ok');
    const left = snapshot(c.patientId);
    for (const table of TABLES) assert.deepEqual(left[`public.${table}`], [], `sobrou dado em ${table}`);
    assert.ok(!(await download(joao, c.photoPath)).ok, 'João ainda lê a foto do paciente apagado');

    await call(bia, 'create_patient', { p_id: c.patientId, p_display_name: 'Bia', p_data: patientData() }); // pode ser aceita ou recusada
    const res = await download(bia, c.photoPath);
    assert.ok(!res.ok, 'Bia, já removida, recriou o paciente com o mesmo id e leu a foto antiga');
  });
});

// ---------------------------------------------------------------- convites

describe('convites', () => {
  const plain = (code) => code.replace('-', '');

  test('o código só aparece ao criar: nem a lista, nem as tabelas, nem o banco o guardam', async () => {
    const invite = await joao.rpc('create_invite', { p_patient: maria.patientId });
    assert.match(invite.code, /^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}$/);

    const invites = await joao.rpc('list_invites', { p_patient: maria.patientId });
    assert.ok(invites.some((i) => i.invite_id === invite.invite_id), 'controle: o convite está na lista');
    for (const i of invites) assert.deepEqual(Object.keys(i).sort(), ['created_at', 'expires_at', 'invite_id'], 'a lista só traz estes campos');

    const tables = sql(`select schemaname || '.' || quote_ident(tablename) as name from pg_tables where schemaname in ('public','private')`);
    let holders = 0;
    for (const { name } of tables) {
      const [found] = sql(`select count(*) filter (where t::text like '%${invite.invite_id}%')::int as invite,
        count(*) filter (where t::text ilike '%${invite.code}%' or t::text ilike '%${plain(invite.code)}%')::int as code from ${name} t`);
      holders += found.invite;
      assert.equal(found.code, 0, `${name} guarda o código às claras`);
    }
    assert.ok(holders > 0, 'controle: o convite deveria existir em alguma tabela');
    for (const [who, user] of [['João', joao], ['Carla', carla]]) {
      const pulled = JSON.stringify(await pullAll(user, maria.patientId));
      assert.ok(!pulled.includes(invite.invite_id) && !pulled.includes(invite.code), `${who}: o convite apareceu na sincronização`);
    }
    await joao.rpc('revoke_invite', { p_invite: invite.invite_id });
  });

  test('as tabelas de private não são lidas nem alteradas por ninguém pela API', async () => {
    const tables = sql(`select tablename as name from pg_tables where schemaname = 'private'`).map((t) => t.name);
    assert.ok(tables.length > 0, 'controle: private deveria ter tabelas');
    for (const table of tables) {
      for (const [who, user] of [['João', joao], ['Carla', carla], ['Estranho', estranho], ['sem login', null]]) {
        for (const headers of [{}, { 'Accept-Profile': 'private', 'Content-Profile': 'private' }]) {
          for (const [method, body] of [['GET'], ['POST', {}], ['DELETE']]) {
            const res = await request(user, method, `/rest/v1/${table}${method === 'DELETE' ? '?id=is.null' : ''}`, { headers, body });
            assert.ok([404, 406].includes(res.status), `${who}, ${method} ${table}: ${show(res)}`);
          }
        }
      }
    }
  });

  test('código usado ou cancelado é invalid_code; already_member não gasta o convite', async () => {
    const c = await careTeam('CONVITE-USO', joao, carla, bia);
    const one = await joao.rpc('create_invite', { p_patient: c.patientId });
    const preview = await dora.rpc('preview_invite', { p_code: plain(one.code).toLowerCase() });
    assert.deepEqual(Object.keys(preview).sort(), ['invited_by', 'patient_name', 'status'], 'a prévia só mostra o necessário');
    assert.equal((await carla.rpc('accept_invite', { p_code: one.code, p_display_name: 'Carla' })).status, 'already_member');
    assert.equal((await dora.rpc('accept_invite', { p_code: one.code, p_display_name: 'Dora' })).status, 'ok');
    assert.equal((await bia.rpc('accept_invite', { p_code: one.code, p_display_name: 'Bia' })).status, 'invalid_code', 'uso único');
    assert.equal((await bia.rpc('preview_invite', { p_code: one.code })).status, 'invalid_code', 'prévia de código usado');

    const two = await joao.rpc('create_invite', { p_patient: c.patientId });
    assert.equal((await joao.rpc('revoke_invite', { p_invite: two.invite_id })).status, 'ok');
    assert.equal((await bia.rpc('accept_invite', { p_code: two.code, p_display_name: 'Bia' })).status, 'invalid_code', 'cancelado');
    assert.deepEqual((await bia.rpc('my_patients')).filter((p) => p.patient_id === c.patientId), [], 'Bia não pode ter entrado');
  });

  test('convite vencido não deixa entrar', async (t) => {
    const [table] = sql(`select table_name as name from information_schema.columns where table_schema = 'private' and column_name in ('patient_id', 'expires_at') group by 1 having count(*) = 2`);
    if (!table) return t.skip('não achei em private uma tabela com patient_id e expires_at para envelhecer o convite');
    const invite = await joao.rpc('create_invite', { p_patient: pedro.patientId });
    assert.equal((await dora.rpc('preview_invite', { p_code: invite.code })).status, 'ok', 'controle: antes de vencer, vale');
    exec(`update private.${table.name} t set created_at = now() - interval '49 hours', expires_at = now() - interval '1 hour' where t::text like '%${invite.invite_id}%'`);
    assert.equal((await dora.rpc('accept_invite', { p_code: invite.code, p_display_name: 'Dora' })).status, 'invalid_code');
    assert.ok(!(await dora.rpc('my_patients')).some((p) => p.patient_id === pedro.patientId));
  });

  test('depois de 10 códigos errados, nem o certo funciona para aquela pessoa', async () => {
    const guesser = await person('Curioso');
    const invite = await joao.rpc('create_invite', { p_patient: maria.patientId });
    for (let i = 0; i < 10; i++) {
      const [fn, args] = i % 2 ? ['accept_invite', { p_display_name: 'Curioso' }] : ['preview_invite', {}];
      assert.equal((await guesser.rpc(fn, { p_code: '2222-2222', ...args })).status, 'invalid_code', `tentativa ${i + 1}`);
    }
    const state = snapshot(maria.patientId);
    assert.equal((await guesser.rpc('preview_invite', { p_code: invite.code })).status, 'too_many_attempts');
    assert.equal((await guesser.rpc('accept_invite', { p_code: invite.code, p_display_name: 'Curioso' })).status, 'too_many_attempts');
    expectUnchanged(state, [maria.patientId], 'tentativas demais');
    assert.deepEqual(await guesser.rpc('my_patients'), []);
    assert.equal((await dora.rpc('preview_invite', { p_code: invite.code })).status, 'ok', 'o limite é só de quem errou');
    await joao.rpc('revoke_invite', { p_invite: invite.invite_id });
  });
});

// ---------------------------------------------------------------- fotos

describe('fotos', () => {
  const outsiders = () => [
    ['Carla no Pedro', carla, pedro],
    ['Estranho na Maria', estranho, maria],
    ['Bia (removida) na Maria', bia, maria],
    ['sem login na Maria', null, maria],
  ];
  const both = () => [maria.patientId, pedro.patientId];
  const listPhotos = (user, prefix) => request(user, 'POST', `/storage/v1/object/list/${BUCKET}`, { body: { prefix, limit: 1000, offset: 0 } });
  const move = (user, kind, from, to, headers) => request(user, 'POST', `/storage/v1/object/${kind}`, { body: { bucketId: BUCKET, sourceKey: from, destinationKey: to }, headers });

  test('a pasta é privada, só JPEG, até 5 MB', () => {
    const [bucket] = sql(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = '${BUCKET}'`);
    assert.ok(bucket, 'a pasta não existe');
    assert.equal(bucket.public, false);
    assert.deepEqual(bucket.allowed_mime_types, ['image/jpeg']);
    assert.ok(bucket.file_size_limit > 0 && bucket.file_size_limit <= 5 * 1024 * 1024, `limite: ${bucket.file_size_limit}`);
  });

  test('ler: membros leem; os outros não, por nenhum endereço', async () => {
    for (const [who, user, c] of [['João', joao, maria], ['João', joao, pedro], ['Carla', carla, maria], ['Rui', rui, pedro]]) {
      const res = await download(user, c.photoPath);
      assert.ok(res.ok && String(res.data).includes(`FOTO-${c.tag}`), `controle: ${who} deveria ler a foto de ${c.tag} (${show(res)})`);
    }
    for (const [who, user, c] of outsiders()) {
      for (const route of ['object/authenticated', 'object', 'object/public', 'object/info', 'object/info/authenticated', 'object/info/public', 'render/image/authenticated', 'render/image/public']) {
        const res = await request(user, 'GET', `/storage/v1/${route}/${BUCKET}/${c.photoPath}`);
        assert.ok(!res.ok, `${who}, ${route}: ${show(res)}`);
      }
      const ghost = await download(user, `${c.patientId}/${uuid()}.jpg`);
      const real = await download(user, c.photoPath);
      assert.deepEqual({ status: real.status, data: real.data }, { status: ghost.status, data: ghost.data }, `${who}: a resposta revela que a foto existe`);
    }
    const open = await joao.http('GET', `/storage/v1/object/public/${BUCKET}/${maria.photoPath}`);
    assert.ok(!open.ok, 'a foto não pode ter endereço público');
    const climb = await carla.http('GET', `/storage/v1/object/authenticated/${BUCKET}/${maria.patientId}%2f..%2f${pedro.patientId}%2f${pedro.prescriptionId}.jpg`);
    assert.ok(!climb.ok, `Carla voltando de pasta: ${show(climb)}`);
  });

  test('listar: cada um só vê as pastas dos seus pacientes', async () => {
    const own = await listPhotos(carla, maria.patientId);
    assert.ok(own.ok && own.data.some((f) => maria.photoPath.endsWith(f.name)), `controle: Carla lista a Maria (${show(own)})`);
    const control = await listPhotos(joao, pedro.patientId);
    assert.ok(control.ok && control.data.some((f) => pedro.photoPath.endsWith(f.name)), `controle: João lista o Pedro (${show(control)})`);
    for (const [who, user, c] of outsiders()) {
      for (const prefix of [c.patientId, `${c.patientId}/`, '']) {
        const res = await listPhotos(user, prefix);
        if (!res.ok) continue;
        expectNoLeak(res.data, c, `${who}, prefixo "${prefix}"`);
        if (prefix) assert.deepEqual(res.data, [], `${who}, prefixo "${prefix}"`);
      }
      const v2 = await request(user, 'POST', `/storage/v1/object/list-v2/${BUCKET}`, { body: { prefix: '', limit: 1000, with_delimiter: false } });
      if (v2.ok) expectNoLeak(v2.data, c, `${who}, list-v2`);
    }
  });

  test('enviar: membros enviam; os outros não', async () => {
    for (const [who, user] of [['João', joao], ['Carla', carla]]) {
      const path = `${maria.patientId}/${uuid()}.jpg`;
      const res = await upload(user, path);
      assert.ok(res.ok && exists(path), `controle: ${who} deveria enviar (${show(res)})`);
    }
    const state = snapshot(...both());
    for (const [who, user, c] of outsiders()) {
      const path = `${c.patientId}/${uuid()}.jpg`;
      for (const [label, res] of [
        ['POST', await upload(user, path)],
        ['POST com x-upsert', await upload(user, path, undefined, { 'x-upsert': 'true' })],
        ['PUT', await upload(user, path, undefined, {}, 'PUT')],
      ]) assert.ok(!res.ok, `${who}, ${label}: ${show(res)}`);
    }
    expectUnchanged(state, both(), 'envio recusado');
  });

  test('envio em partes (TUS) é recusado para todos', async () => {
    const b64 = (text) => Buffer.from(text).toString('base64');
    const start = (user, path, headers = {}) =>
      request(user, 'POST', '/storage/v1/upload/resumable', {
        headers: { 'Tus-Resumable': '1.0.0', 'Upload-Length': '20', 'Upload-Metadata': `bucketName ${b64(BUCKET)},objectName ${b64(path)},contentType ${b64('image/jpeg')}`, ...headers },
      });
    const state = snapshot(...both());
    for (const [who, user, c] of [['João', joao, maria], ['Carla', carla, maria], ...outsiders()]) {
      const res = await start(user, `${c.patientId}/${uuid()}.jpg`);
      assert.ok(!res.ok, `${who}: ${show(res)}`);
    }
    const replace = await start(joao, maria.photoPath, { 'x-upsert': 'true' });
    assert.ok(!replace.ok, `João substituindo: ${show(replace)}`);
    expectUnchanged(state, both(), 'TUS');
  });

  test('substituir: ninguém troca um arquivo existente, nem o principal', async () => {
    const state = snapshot(...both());
    for (const [who, user, c] of [['João', joao, maria], ['Carla', carla, maria], ...outsiders()]) {
      const other = photo('TROCADA');
      for (const [label, res] of [
        ['POST', await upload(user, c.photoPath, other)],
        ['POST com x-upsert', await upload(user, c.photoPath, other, { 'x-upsert': 'true' })],
        ['PUT', await upload(user, c.photoPath, other, {}, 'PUT')],
        ['PUT com x-upsert', await upload(user, c.photoPath, other, { 'x-upsert': 'true' }, 'PUT')],
      ]) assert.ok(!res.ok, `${who}, ${label}: ${show(res)}`);
    }
    expectUnchanged(state, both(), 'substituição');
    const res = await download(joao, maria.photoPath);
    assert.ok(String(res.data).includes(`FOTO-${maria.tag}`), 'o conteúdo original continua');
  });

  test('mover e copiar não atravessam pacientes nem contornam a substituição', async () => {
    const spare = `${maria.patientId}/${uuid()}.jpg`;
    assert.ok((await upload(carla, spare)).ok, 'controle: foto avulsa da Maria');
    const free = (c) => `${c.patientId}/${uuid()}.jpg`;
    const state = snapshot(...both());
    for (const kind of ['move', 'copy']) {
      const attacks = [
        ['Carla leva a foto do Pedro para a Maria', carla, pedro.photoPath, free(maria)],
        ['Carla põe uma foto da Maria no Pedro', carla, maria.photoPath, free(pedro)],
        ['Carla mexe dentro do Pedro', carla, pedro.photoPath, free(pedro)],
        ['Estranho', estranho, maria.photoPath, free(maria)],
        ['Bia (removida)', bia, maria.photoPath, free(maria)],
        ['sem login', null, maria.photoPath, free(maria)],
        ['João por cima de uma existente', joao, spare, maria.photoPath],
      ];
      for (const [label, user, from, to] of attacks) {
        for (const headers of [{}, { 'x-upsert': 'true' }]) {
          const res = await move(user, kind, from, to, headers);
          assert.ok(!res.ok, `${kind}, ${label}${headers['x-upsert'] ? ' com x-upsert' : ''}: ${show(res)}`);
        }
      }
    }
    for (const [who, user] of [['João', joao], ['Carla', carla]]) {
      const res = await move(user, 'move', maria.photoPath, free(maria));
      assert.ok(!res.ok, `${who} tirou do lugar uma foto usada por uma receita: ${show(res)}`);
    }
    expectUnchanged(state, both(), 'mover e copiar');
  });

  test('apagar: só membro, e só foto que nenhuma receita usa', async () => {
    const remove = (user, path) => request(user, 'DELETE', `/storage/v1/object/${BUCKET}/${path}`);
    const removeMany = (user, path) => request(user, 'DELETE', `/storage/v1/object/${BUCKET}`, { body: { prefixes: [path] } });
    const spare = {};
    for (const c of [maria, pedro]) {
      spare[c.tag] = `${c.patientId}/${uuid()}.jpg`;
      assert.ok((await upload(joao, spare[c.tag])).ok, 'controle: foto avulsa');
    }
    const state = snapshot(...both());
    for (const [who, user, c] of outsiders()) {
      for (const path of [c.photoPath, spare[c.tag]]) {
        const one = await remove(user, path);
        assert.ok(!one.ok, `${who}: ${show(one)}`);
        const many = await removeMany(user, path); // em lote, o Storage responde 200 com lista vazia
        if (many.ok) assert.deepEqual(many.data, [], `${who}, em lote`);
      }
    }
    for (const [who, user] of [['João', joao], ['Carla', carla]]) {
      const one = await remove(user, maria.photoPath);
      assert.ok(!one.ok, `${who} apagou uma foto em uso: ${show(one)}`);
      await removeMany(user, maria.photoPath);
    }
    // Foto avulsa de outra pessoa: a convidada não apaga, nem em lote.
    assert.ok(!(await remove(carla, spare[maria.tag])).ok, 'Carla apagou a avulsa que João enviou');
    await removeMany(carla, spare[maria.tag]);
    expectUnchanged(state, both(), 'apagar recusado');

    const hers = `${maria.patientId}/${uuid()}.jpg`;
    const forJoao = `${maria.patientId}/${uuid()}.jpg`;
    for (const path of [hers, forJoao]) assert.ok((await upload(carla, path)).ok, 'controle: Carla envia');
    const own = await remove(carla, hers);
    assert.ok(own.ok && !exists(hers), `controle: Carla apaga a avulsa que ela enviou (${show(own)})`);
    for (const path of [forJoao, spare[maria.tag]]) {
      const res = await remove(joao, path);
      assert.ok(res.ok && !exists(path), `controle: o principal apaga qualquer avulsa (${show(res)})`);
    }
  });

  test('no máximo 200 arquivos por paciente', async () => {
    const c = await careTeam('LIMITE-FOTOS', joao, carla, bia);
    // Preenche direto no banco: 199 envios pela API só deixariam o teste lento.
    exec(`insert into storage.objects (bucket_id, name, owner_id) select '${BUCKET}', '${c.patientId}/' || gen_random_uuid() || '.jpg', '${joao.id}' from generate_series(1, 199)`);
    const last = `${c.patientId}/${uuid()}.jpg`;
    assert.ok((await upload(carla, last)).ok, 'o 200º deveria passar');
    const over = `${c.patientId}/${uuid()}.jpg`;
    assert.ok(!(await upload(carla, over)).ok && !exists(over), 'o 201º passou');
    assert.ok((await upload(joao, `${maria.patientId}/${uuid()}.jpg`)).ok, 'controle: o limite é por paciente');
    // As 199 linhas não têm arquivo: só elas saem direto do banco. A enviada pela API sai pela API.
    assert.ok((await request(joao, 'DELETE', `/storage/v1/object/${BUCKET}/${last}`)).ok, 'limpeza: o principal apaga a avulsa');
    exec(`begin; set local storage.allow_delete_query = 'true'; delete from storage.objects where bucket_id = '${BUCKET}' and name like '${c.patientId}/%'; commit`);
  });

  test('URL assinada: quem não lê a foto também não consegue um link', async () => {
    const state = snapshot(...both());
    for (const [who, user, c] of outsiders()) {
      const one = await request(user, 'POST', `/storage/v1/object/sign/${BUCKET}/${c.photoPath}`, { body: { expiresIn: 60 } });
      assert.ok(!one.ok, `${who}: ${show(one)}`);
      const many = await request(user, 'POST', `/storage/v1/object/sign/${BUCKET}`, { body: { expiresIn: 60, paths: [c.photoPath] } });
      if (many.ok) assert.ok(many.data.every((item) => !item.signedURL), `${who}, em lote: ${show(many)}`);
      const write = await request(user, 'POST', `/storage/v1/object/upload/sign/${BUCKET}/${c.patientId}/${uuid()}.jpg`, { body: {} });
      assert.ok(!write.ok, `${who}, link de envio: ${show(write)}`);
    }
    for (const user of [joao, carla]) {
      const replace = await user.http('POST', `/storage/v1/object/upload/sign/${BUCKET}/${maria.photoPath}`, { body: {}, headers: { 'x-upsert': 'true' } });
      if (!replace.ok) continue;
      const res = await http('PUT', `/storage/v1${replace.data.url}`, { body: photo('TROCADA'), headers: { ...JPEG, 'x-upsert': 'true' } });
      assert.ok(!res.ok, `${user.name} substituiu a foto por um link assinado: ${show(res)}`);
    }
    expectUnchanged(state, both(), 'URL assinada');
  });

  test('tipo e tamanho errados são recusados', async () => {
    const state = snapshot(...both());
    for (const type of ['image/png', 'image/svg+xml', 'text/html', 'application/pdf', 'application/octet-stream']) {
      const res = await upload(joao, `${maria.patientId}/${uuid()}.jpg`, undefined, { 'Content-Type': type });
      assert.ok(!res.ok, `${type}: ${show(res)}`);
    }
    const big = await upload(joao, `${maria.patientId}/${uuid()}.jpg`, new Uint8Array(5 * 1024 * 1024 + 1));
    assert.ok(!big.ok, `mais de 5 MB: ${show(big)}`);
    expectUnchanged(state, both(), 'tipo e tamanho');
    const path = `${maria.patientId}/${uuid()}.jpg`;
    const fine = await upload(joao, path, new Uint8Array(4 * 1024 * 1024));
    assert.ok(fine.ok && exists(path), `controle: 4 MB deveria passar (${show(fine)})`);
  });

  test('caminho fora de <paciente>/<receita>.jpg é recusado até para o principal', async () => {
    const p = maria.patientId;
    const id = uuid();
    const paths = [
      `${id}.jpg`, `${p}/foto.jpg`, `${p}/${id}`, `${p}/${id}.png`, `${p}/${id}.jpeg`, `${p}/${id}.JPG`, `${p}/${id}.jpg.html`, `${p}/x${id}.jpg`,
      `${p}/sub/${id}.jpg`, `sub/${p}/${id}.jpg`, `${p}/${id}/${id}.jpg`, `${p.toUpperCase()}/${id}.jpg`, `${p}%2f..%2f${pedro.patientId}%2f${id}.jpg`, `${uuid()}/${id}.jpg`, `nao-e-uuid/${id}.jpg`,
    ];
    const count = () => sql(`select count(*)::int as n from storage.objects where name like '%${id}%' or name = '${p}/foto.jpg'`)[0].n;
    for (const path of paths) {
      const res = await upload(joao, path);
      assert.ok(!res.ok, `${path}: ${show(res)}`);
    }
    assert.equal(count(), 0);
    assert.ok((await upload(joao, `${p}/${id}.jpg`)).ok && count() === 1, 'controle: o caminho certo passa');
  });

  test('ninguém administra as pastas pelo app', async () => {
    const buckets = () => sql(`select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id`);
    const state = { buckets: buckets(), ...snapshot(...both()) };
    for (const [who, user] of [['João', joao], ['Carla', carla], ['Estranho', estranho], ['sem login', null]]) {
      for (const [method, path, body] of [
        ['PUT', `/bucket/${BUCKET}`, { public: true }],
        ['POST', '/bucket', { id: 'nova', name: 'nova', public: true }],
        ['DELETE', `/bucket/${BUCKET}`],
      ]) {
        const res = await request(user, method, `/storage/v1${path}`, { body });
        assert.ok(!res.ok, `${who}, ${method} ${path}: ${show(res)}`);
      }
      await request(user, 'POST', `/storage/v1/bucket/${BUCKET}/empty`, { body: {} }); // pode responder 200 sem ter apagado nada
    }
    assert.deepEqual({ buckets: buckets(), ...snapshot(...both()) }, state);
  });
});

// ---------------------------------------------------------------- tempo real

describe('aviso em tempo real', () => {
  const open = [];
  after(() => open.forEach((socket) => socket.close()));

  /** Entra num canal. Devolve a resposta do servidor e os avisos recebidos. */
  function listen(user, topic, isPrivate = true) {
    const socket = new WebSocket(`${API.replace('http', 'ws')}/realtime/v1/websocket?apikey=${PUBLISHABLE}&vsn=1.0.0`);
    open.push(socket);
    const name = `realtime:${topic}`;
    const events = [];
    const waiting = [];
    const send = (event, payload, ref = '2') => socket.send(JSON.stringify({ topic: name, event, payload, ref, join_ref: '1' }));
    const joined = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`sem resposta do tempo real em ${topic}`)), 20_000);
      socket.onerror = () => reject(new Error('conexão de tempo real falhou'));
      socket.onopen = () => {
        const config = { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: isPrivate };
        send('phx_join', { config, ...(user ? { access_token: user.token } : {}) }, '1');
      };
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.event === 'phx_reply' && message.ref === '1') {
          clearTimeout(timer);
          resolve(message.payload);
        }
        if (message.event === 'broadcast') {
          events.push(message.payload);
          waiting.splice(0).forEach((wake) => wake());
        }
      };
    });
    const next = () =>
      events.length > 0
        ? Promise.resolve()
        : new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('o aviso não chegou em 15 s')), 15_000);
            waiting.push(() => (clearTimeout(timer), resolve()));
          });
    return { joined, events, send, next };
  }
  const topic = (c) => `patient:${c.patientId}`;

  test('só membro ativo entra no canal do paciente', async () => {
    for (const [who, user, c] of [['João', joao, pedro], ['Carla', carla, maria]]) {
      const reply = await listen(user, topic(c)).joined;
      assert.equal(reply.status, 'ok', `controle: ${who} deveria entrar (${JSON.stringify(reply)})`);
    }
    for (const [who, user, c] of [['Carla no Pedro', carla, pedro], ['Estranho', estranho, maria], ['Bia (removida)', bia, maria], ['sem login', null, maria]]) {
      const reply = await listen(user, topic(c)).joined;
      assert.equal(reply.status, 'error', `${who} entrou no canal`);
      assert.match(JSON.stringify(reply), /unauthorized|permission/i, `${who}: a recusa deveria ser de permissão`);
    }
  });

  test('o aviso só traz a versão, e ninguém envia avisos pelo app', async () => {
    const joaoSide = listen(joao, topic(maria));
    const carlaSide = listen(carla, topic(maria));
    const publicSide = listen(estranho, topic(maria), false); // canal público de mesmo nome
    assert.equal((await joaoSide.joined).status, 'ok');
    assert.equal((await carlaSide.joined).status, 'ok');
    await publicSide.joined;

    const fake = { version: 999_999_999 };
    carlaSide.send('broadcast', { type: 'broadcast', event: 'changed', payload: fake });
    publicSide.send('broadcast', { type: 'broadcast', event: 'changed', payload: fake });
    for (const user of [carla, estranho, null]) {
      await request(user, 'POST', '/realtime/v1/api/broadcast', { body: { messages: [{ topic: topic(maria), event: 'changed', payload: fake, private: true }] } });
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.deepEqual(joaoSide.events, [], 'João recebeu um aviso forjado');

    await carla.rpc('add_stock_movement', purchaseArgs(maria.medicationId));
    await joaoSide.next();
    const [{ event, payload }] = joaoSide.events;
    const { version } = sql(`select version from public.patients where id = '${maria.patientId}'`)[0];
    assert.equal(event, 'changed');
    assert.equal(Number(payload.version), Number(version));
    // `id` é posto pelo próprio Supabase em toda mensagem enviada pelo banco.
    assert.deepEqual(Object.keys(payload).filter((k) => !['version', 'id'].includes(k)), [], 'o aviso leva mais do que a versão');
    assert.deepEqual(publicSide.events, [], 'o aviso vazou para o canal público');
  });
});
