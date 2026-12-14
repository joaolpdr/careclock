// Envio em lote e retirada do segundo registro, segundo docs/SERVIDOR.md.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { doseArgs, http, join, medicationData, newPatient, newUser, patientData, pullAll, sql, stockOf, uuid } from './helpers.mjs';

const op = (fn, args) => ({ fn, args });
const push = (user, operations) => user.rpc('push', { p_operations: operations });
const offline = (medication, over) => doseArgs(medication, { p_offline: true, ...over });

async function team() {
  const owner = await newUser('Joao');
  const guest = await newUser('Carla');
  const p = await newPatient(owner);
  return { ...p, owner, guest, guestMember: await join(owner, p.patientId, guest) };
}

test('um lote cria paciente, remédio, estoque, receita e dose, e reenviá-lo não duplica', async () => {
  const owner = await newUser('Joao');
  const [patient, med] = [uuid(), uuid()];
  const at = `${new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)}T23:00:00Z`;
  const batch = [
    op('create_patient', { p_id: patient, p_display_name: 'João', p_data: patientData() }),
    op('save_medication', { p_patient: patient, p_id: med, p_data: medicationData() }),
    op('add_stock_movement', { p_id: uuid(), p_medication: med, p_kind: 'COUNT', p_amount: 10, p_clock: Date.now() - 1000 }),
    op('add_prescription', { p_id: uuid(), p_medication: med, p_issued_on: '2026-12-01', p_validity_days: 30, p_prescriber: null, p_photo_path: null }),
    op('record_dose', offline(med, { p_scheduled_at: at })),
  ];
  const first = await push(owner, batch);
  assert.deepEqual(first.map((r) => r.status), Array(5).fill('ok'));
  assert.deepEqual(await push(owner, batch), first);
  const all = await pullAll(owner, patient);
  assert.deepEqual([all.medications.length, all.prescriptions.length, all.dose_records.length, stockOf(all.stock_movements, med)], [1, 1, 1, 9]);
});

test('uma operação recusada não derruba as outras, e cada papel continua valendo', async () => {
  const t = await team();
  const results = await push(t.guest, [
    op('record_dose', offline(t.medicationId)),
    op('delete_medication', { p_id: t.medicationId }),
    op('save_medication', { p_patient: t.patientId, p_id: t.medicationId, p_data: { name: 'Trocado' } }),
    op('record_dose', offline('isto não é um uuid')),
    op('remove_member', { p_patient: t.patientId, p_member: t.memberId }),
    op('undo_dose', { p_record: uuid(), p_movement_id: uuid() }),
    op('add_stock_movement', { p_id: uuid(), p_medication: t.medicationId, p_kind: 'PURCHASE', p_amount: 5, p_clock: Date.now() }),
    {},
    null,
  ]);
  assert.deepEqual(results.map((r) => r.error ?? r.status), ['ok', 'forbidden', 'forbidden', 'invalid', 'invalid', 'not_found', 'ok', 'invalid', 'invalid']);
  const all = await pullAll(t.owner, t.patientId);
  assert.equal(all.medications[0].name, 'Losartana');
  assert.equal(stockOf(all.stock_movements, t.medicationId), 14);
});

test('estranho não alcança nada pelo lote; sem login ele é recusado inteiro; passar de 100 também', async () => {
  const t = await team();
  const stranger = await newUser('Estranho');
  const before = await pullAll(t.owner, t.patientId);
  const results = await push(stranger, [
    op('record_dose', offline(t.medicationId)),
    op('delete_patient', { p_patient: t.patientId }),
    op('create_patient', { p_id: t.patientId, p_display_name: 'X', p_data: patientData() }),
  ]);
  assert.deepEqual(results, Array(3).fill({ error: 'not_found' }));
  const anon = await http('POST', '/rest/v1/rpc/push', { body: { p_operations: [op('delete_patient', { p_patient: t.patientId })] } });
  assert.ok(!anon.ok);
  await assert.rejects(push(t.owner, Array(101).fill(op('leave_patient', { p_patient: t.patientId }))), { message: 'invalid' });
  assert.deepEqual(await pullAll(t.owner, t.patientId), before);
});

test('um lote gera um só aviso, com a versão final', async () => {
  const t = await team();
  const count = () => sql(`select count(*)::int as n, max((payload ->> 'version')::int) as v from realtime.messages where topic = 'patient:${t.patientId}'`)[0];
  const before = count();
  const med = t.medicationId;
  await push(t.owner, Array.from({ length: 40 }, () => op('add_stock_movement', { p_id: uuid(), p_medication: med, p_kind: 'PURCHASE', p_amount: 1, p_clock: Date.now() })));
  const after = count();
  // Sem ninguém conectado ao tempo real, a partição do dia pode não existir e nada é gravado.
  assert.ok(after.n - before.n <= 1, `${after.n - before.n} avisos`);
  if (after.n > before.n) assert.equal(after.v, (await pullAll(t.owner, t.patientId)).version);
});

test('quem desfaz o próprio segundo registro o retira; os outros não podem', async () => {
  const t = await team();
  await t.owner.rpc('record_dose', offline(t.medicationId));
  const second = offline(t.medicationId);
  assert.equal((await t.guest.rpc('record_dose', second)).status, 'conflict');
  const undo = { p_record: second.p_id, p_movement_id: uuid() };
  await assert.rejects(t.owner.rpc('undo_dose', undo), { message: 'forbidden' });
  assert.equal((await t.guest.rpc('undo_dose', undo)).status, 'ok');
  assert.equal((await t.guest.rpc('undo_dose', undo)).status, 'ok', 'reenvio');
  const all = await pullAll(t.owner, t.patientId);
  assert.deepEqual([all.dose_records.length, all.dose_conflicts.length, stockOf(all.stock_movements, t.medicationId)], [1, 0, 9]);
  assert.equal(all.tombstones.find((x) => x.id === second.p_id).kind, 'dose_conflict');
  assert.equal((await t.guest.rpc('record_dose', second)).status, 'deleted', 'reenvio do registro retirado');
});

test('segundo registro já decidido não pode ser retirado', async () => {
  const t = await team();
  await t.owner.rpc('record_dose', offline(t.medicationId));
  const second = offline(t.medicationId);
  await t.guest.rpc('record_dose', second);
  await t.owner.rpc('resolve_conflict', { p_conflict: second.p_id, p_resolution: 'BOTH' });
  await assert.rejects(t.guest.rpc('undo_dose', { p_record: second.p_id, p_movement_id: uuid() }), { message: 'not_found' });
  assert.equal(stockOf((await pullAll(t.owner, t.patientId)).stock_movements, t.medicationId), 8);
});

test('contagem e dose do mesmo lote com relógio adiantado mantêm a ordem', async () => {
  const t = await team();
  const ahead = Date.now() + 3_600_000;
  for (let i = 0; i < 20; i++) {
    await push(t.owner, [
      op('add_stock_movement', { p_id: uuid(), p_medication: t.medicationId, p_kind: 'COUNT', p_amount: 10, p_clock: ahead + i * 10 }),
      op('add_stock_movement', { p_id: uuid(), p_medication: t.medicationId, p_kind: 'PURCHASE', p_amount: 1, p_clock: ahead + i * 10 + 1 }),
    ]);
    assert.equal(stockOf((await pullAll(t.owner, t.patientId)).stock_movements, t.medicationId), 11);
  }
});

test('remédio editado depois de muitas doses vem junto com a primeira página', async () => {
  const t = await team();
  for (let k = 0; k < 6; k++) {
    await push(t.owner, Array.from({ length: 100 }, () => op('add_stock_movement', { p_id: uuid(), p_medication: t.medicationId, p_kind: 'PURCHASE', p_amount: 1, p_clock: Date.now() })));
  }
  await t.owner.rpc('save_medication', { p_patient: t.patientId, p_id: t.medicationId, p_data: { name: 'Editado' } });
  const page = await t.guest.rpc('pull_changes', { p_patient: t.patientId, p_after: 0 });
  assert.equal(page.done, false);
  assert.deepEqual(page.medications.map((m) => m.name), ['Editado']);
  assert.equal(page.members.length, 2);
});
