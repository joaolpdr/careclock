import type { Phone, RecordedDose } from './phone';
import { sql } from './server';
import { pending, phoneState, serverState } from './state';

/** Todos sincronizam, sem falhas de rede, até um giro inteiro terminar sem nada novo. */
export async function settle(phones: Phone[], maxRounds = 8): Promise<void> {
  for (const phone of phones) phone.net.heal();
  let before = '';
  let outcomes = '';
  for (let round = 0; round < maxRounds; round++) {
    const results: string[] = [];
    for (const phone of phones) {
      const outcome = await phone.sync();
      results.push(`${phone.name}=${outcome.status}${outcome.error ? ` (${String(outcome.error)})` : ''}`);
    }
    outcomes = results.join(', ');
    const now = JSON.stringify(phones.map((p) => [p.queue().length, p.syncRows(), p.events().length]));
    if (now === before && phones.every((p) => p.queue().length === 0) && !/=(?!ok)/.test(outcomes)) return;
    before = now;
  }
  throw new Error(`Não estabilizou em ${maxRounds} giros. Último: ${outcomes}. Filas: ${JSON.stringify(phones.map((p) => p.queue()))}`);
}

/** Garantias 1 e 3: cada celular é igual ao servidor (e, por isso, igual aos outros), e o estoque fecha com as doses. */
export function expectConverged(phones: Phone[], patientUid: string): void {
  const server = serverState(patientUid);
  expect(server).not.toBeNull();
  for (const phone of phones) {
    expect({ phone: phone.name, queue: pending(phone, patientUid) }).toEqual({ phone: phone.name, queue: [] });
    // Uma linha com `version` nula apareceria aqui como diferença: no servidor toda versão é um número.
    expect({ phone: phone.name, ...phoneState(phone, patientUid) }).toEqual({ phone: phone.name, ...server });
  }
  expectStockMatchesDoses(patientUid);
}

/** Garantia 3, direto no servidor: o saldo dos movimentos de dose é exatamente o das doses que valem. */
export function expectStockMatchesDoses(patientUid: string): void {
  const wrong = sql(
    `select m.id,
       (select coalesce(sum(s.amount), 0) from public.stock_movements s where s.medication_id = m.id and s.kind = 'DOSE') as moved,
       (select coalesce(sum(d.amount), 0) from public.dose_records d where d.medication_id = m.id and d.stock_applied)
       + (select coalesce(sum(c.amount), 0) from public.dose_conflicts c where c.medication_id = m.id and c.stock_applied and c.resolution = 'BOTH') as given
     from public.medications m where m.patient_id = '${patientUid}'`,
  ).filter((r) => Math.abs(Number(r.moved) + Number(r.given)) > 1e-9);
  expect(wrong).toEqual([]);
}

/**
 * Garantia 2: todo registro de dose feito num celular está no servidor (valendo ou como conflito), foi desfeito por alguém,
 * ou ficou num evento daquele celular.
 */
export function expectNothingLost(phones: Phone[]): void {
  const recorded = phones.flatMap((p) => p.recorded);
  if (!recorded.length) return;
  const known = new Set(
    sql<{ id: string }>(
      `select id from public.dose_records union all select id from public.dose_conflicts
       union all select id from public.tombstones where kind in ('medication', 'dose_record', 'dose_conflict')`,
    ).map((r) => r.id),
  );
  const undone = new Set(phones.flatMap((p) => [...p.undone]));
  const explained = (d: RecordedDose) => {
    if (known.has(d.uid) || known.has(d.medicationUid) || undone.has(d.uid)) return true;
    const events = phones.find((p) => p.name === d.phone)!.events();
    return events.some((e) => JSON.stringify(e.payload).includes(d.uid));
  };
  expect(recorded.filter((d) => !explained(d))).toEqual([]);
}

/** Um "desfazer" não pode sumir: se o registro continua no servidor, o pedido chegou lá (e foi recusado ou só tirou um dos dois). */
export function expectUndosDelivered(phones: Phone[]): void {
  const alive = new Set(sql<{ id: string }>('select id from public.dose_records').map((r) => r.id));
  const asked = new Set(phones.flatMap((p) => p.net.sent.flatMap((op) => (op.fn === 'undo_dose' ? [op.args.p_record] : []))));
  expect(phones.flatMap((p) => [...p.undone]).filter((uid) => alive.has(uid) && !asked.has(uid))).toEqual([]);
}
