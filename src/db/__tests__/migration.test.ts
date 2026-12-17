import fs from 'node:fs';
import path from 'node:path';

import initSqlJs, { type Database } from 'sql.js';

const folder = path.resolve(__dirname, '../../../drizzle');
const files = fs.readdirSync(folder).filter((f) => f.endsWith('.sql')).sort();
const run = (client: Database, names: string[]) => {
  for (const name of names)
    for (const statement of fs.readFileSync(path.join(folder, name), 'utf8').split('--> statement-breakpoint')) client.run(statement);
};

const rows = (client: Database, query: string) => {
  const [result] = client.exec(query);
  return result ? result.values.map((v) => Object.fromEntries(v.map((value, i) => [result.columns[i], value]))) : [];
};

/** Banco como estava na versão anterior (até a migração 0003), com dados de verdade. */
async function previousVersion() {
  const SQL = await initSqlJs();
  const client = new SQL.Database();
  client.run('PRAGMA foreign_keys = ON;');
  run(client, files.filter((f) => f < '0004'));
  const t = (h: number, d = 5) => new Date(2026, 11, d, h).getTime();
  client.run(`
    INSERT INTO profiles (id, name, is_owner) VALUES (1, 'Ana', 1), (2, 'Maria', 0);
    INSERT INTO medications (id, profile_id, name, unit, treatment_type, prescription_type, starts_at, schedule_kind, schedule_times, interval_hours, dose_amount, stock_quantity, stock_known)
    VALUES (1, 1, 'Fixo', 'comprimido', 'CONTINUOUS', 'SIMPLES', ${t(8, 1)}, 'FIXED_TIMES', '["08:00"]', NULL, 1, 27.5, 1),
           (2, 2, 'Intervalo', 'comprimido', 'CONTINUOUS', 'ISENTO', ${t(8, 1)}, 'INTERVAL', NULL, 12, 1, 0, 0);
    INSERT INTO prescriptions (id, medication_id, issued_on, validity_days, photo_uri) VALUES (1, 1, '2026-11-01', 30, 'receitas/1-1.heic');
    INSERT INTO dose_logs (id, medication_id, scheduled_at, recorded_at, status, amount, taken_at, snoozed_until, note)
    VALUES (1, 1, ${t(8)}, ${t(9)}, 'TAKEN', 1, ${t(9)}, NULL, NULL),
           (2, 1, ${t(8, 6)}, ${t(8, 6)}, 'SKIPPED', 1, NULL, NULL, 'Passei mal'),
           (3, 1, ${t(8, 7)}, ${t(8, 7)}, 'SNOOZED', 1, NULL, ${t(9, 7)}, NULL),
           (4, 2, ${t(20)}, ${t(20)}, 'TAKEN', 1, ${t(20)}, NULL, NULL);
    INSERT INTO trips (id, departure_on, return_on) VALUES (1, '2026-12-20', '2026-12-27');
  `);
  return { client, t };
}

describe('atualização do banco da versão anterior', () => {
  it('não perde pessoas, remédios, receitas, doses nem viagens', async () => {
    const { client } = await previousVersion();
    const keep: Record<string, string> = {
      profiles: 'SELECT id, name, is_owner, created_at FROM profiles',
      medications: 'SELECT id, profile_id, name, starts_at, schedule_kind, schedule_times, interval_hours, dose_amount, stock_quantity, stock_known FROM medications',
      prescriptions: 'SELECT id, medication_id, issued_on, validity_days, photo_uri FROM prescriptions',
      doses: "SELECT id, medication_id, scheduled_at, recorded_at, status, amount, taken_at, note FROM dose_logs WHERE status <> 'SNOOZED'",
      trips: 'SELECT id, departure_on, return_on FROM trips',
    };
    const snapshot = () => Object.fromEntries(Object.entries(keep).map(([k, q]) => [k, rows(client, q)]));
    const before = snapshot();
    expect(before.doses).toHaveLength(3);
    run(client, files.filter((f) => f >= '0004'));
    expect(snapshot()).toEqual(before);
  });

  it('cria identificadores, horários do paciente, movimentos de estoque e adiamentos locais', async () => {
    const { client, t } = await previousVersion();
    run(client, files.filter((f) => f >= '0004'));

    for (const table of ['profiles', 'medications', 'prescriptions', 'dose_logs', 'trips']) {
      const uids = rows(client, `SELECT uid FROM ${table}`).map((r) => r.uid as string);
      expect(uids.every((u) => /^[0-9A-Fa-f-]{36}$/.test(u))).toBe(true);
      expect(new Set(uids).size).toBe(uids.length);
    }
    expect(rows(client, 'SELECT id, dose_key FROM dose_logs ORDER BY id')).toEqual([
      { id: 1, dose_key: '2026-12-05T08:00' },
      { id: 2, dose_key: '2026-12-06T08:00' },
      { id: 4, dose_key: `${new Date(t(20)).toISOString().slice(0, 16)}Z` },
    ]);
    expect(rows(client, 'SELECT medication_id, dose_key, until FROM dose_snoozes')).toEqual([
      { medication_id: 1, dose_key: '2026-12-07T08:00', until: t(9, 7) },
    ]);
    // Estoque não informado não vira contagem zero.
    expect(rows(client, 'SELECT medication_id, kind, amount FROM stock_movements')).toEqual([{ medication_id: 1, kind: 'COUNT', amount: 27.5 }]);
    expect(rows(client, 'PRAGMA foreign_key_check')).toEqual([]);
  });
});

describe('chave de dose com "#id" (adiar antigo)', () => {
  /** Mesmo minuto da dose 1 (08:00 do dia 5), alguns segundos depois: antes da 0004 eram linhas diferentes. */
  async function withOldSnooze() {
    const { client, t } = await previousVersion();
    client.run(`
      DELETE FROM dose_logs WHERE id = 1;
      INSERT INTO dose_logs (id, medication_id, scheduled_at, recorded_at, status, amount, taken_at, snoozed_until, note)
      VALUES (1, 1, ${t(8)}, ${t(8)}, 'SNOOZED', 1, NULL, ${t(9)}, NULL),
             (5, 1, ${t(8) + 30_000}, ${t(9)}, 'TAKEN', 1, ${t(9)}, NULL, NULL);
    `);
    return { client, t };
  }

  it('quem ainda não atualizou: a dose tomada fica com a chave limpa', async () => {
    const { client } = await withOldSnooze();
    // Sem contar com o reparo da 0010.
    run(client, files.filter((f) => f >= '0004' && f < '0010'));
    expect(rows(client, 'SELECT id, status, dose_key FROM dose_logs WHERE medication_id = 1 ORDER BY id')).toEqual([
      { id: 2, status: 'SKIPPED', dose_key: '2026-12-06T08:00' },
      { id: 5, status: 'TAKEN', dose_key: '2026-12-05T08:00' },
    ]);
  });

  it('duas doses registradas no mesmo minuto: continua valendo a de menor id, como antes', async () => {
    const { client, t } = await previousVersion();
    client.run(`INSERT INTO dose_logs (id, medication_id, scheduled_at, recorded_at, status, amount) VALUES (5, 1, ${t(8) + 30_000}, ${t(9)}, 'SKIPPED', 1)`);
    run(client, files.filter((f) => f >= '0004'));
    expect(rows(client, 'SELECT id, dose_key FROM dose_logs WHERE id IN (1, 5) ORDER BY id')).toEqual([
      { id: 1, dose_key: '2026-12-05T08:00' },
      { id: 5, dose_key: '2026-12-05T08:00#5' },
    ]);
  });

  it('quem já atualizou: a 0010 devolve a chave limpa só quando ela está livre', async () => {
    const { client, t } = await previousVersion();
    run(client, files.filter((f) => f >= '0004' && f < '0010'));
    // Estado deixado pela 0004 antiga: o "adiar" ficou com a chave limpa e foi apagado; as doses ficaram com "#id".
    client.run(`
      UPDATE dose_logs SET dose_key = dose_key || '#1' WHERE id = 1;
      INSERT INTO dose_logs (id, uid, medication_id, dose_key, scheduled_at, recorded_at, status, amount) VALUES
        (6, 'u6', 1, '2026-12-06T08:00#6', ${t(8, 6) + 30_000}, ${t(9, 6)}, 'TAKEN', 1),
        (7, 'u7', 1, '2026-12-09T08:00#7', ${t(8, 9)}, ${t(8, 9)}, 'SKIPPED', 1),
        (8, 'u8', 1, '2026-12-09T08:00#8', ${t(8, 9) + 30_000}, ${t(8, 9)}, 'TAKEN', 1);
      INSERT INTO dose_snoozes (medication_id, dose_key, scheduled_at, until) VALUES (1, '2026-12-05T08:00#3', ${t(8)}, ${t(9)});
    `);
    run(client, files.filter((f) => f >= '0010'));
    expect(rows(client, 'SELECT id, dose_key FROM dose_logs WHERE medication_id = 1 ORDER BY id')).toEqual([
      { id: 1, dose_key: '2026-12-05T08:00' },
      { id: 2, dose_key: '2026-12-06T08:00' },
      // A chave limpa já é da dose 2: continua marcada.
      { id: 6, dose_key: '2026-12-06T08:00#6' },
      // Duas marcadas com a mesma chave: só a de menor id volta.
      { id: 7, dose_key: '2026-12-09T08:00' },
      { id: 8, dose_key: '2026-12-09T08:00#8' },
    ]);
    expect(rows(client, 'SELECT dose_key FROM dose_snoozes ORDER BY dose_key')).toEqual([{ dose_key: '2026-12-07T08:00' }]);
  });

  it('sem marcas, a 0010 não muda nada', async () => {
    const { client } = await previousVersion();
    run(client, files.filter((f) => f >= '0004' && f < '0010'));
    const before = rows(client, 'SELECT * FROM dose_logs ORDER BY id');
    run(client, files.filter((f) => f >= '0010'));
    expect(rows(client, 'SELECT * FROM dose_logs ORDER BY id')).toEqual(before);
  });
});
