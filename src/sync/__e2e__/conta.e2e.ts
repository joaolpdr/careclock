/**
 * Conta de ponta a ponta (docs/CONTA.md): login por código de verdade, plano ao entrar, sair.
 * Celulares com o serviço da conta do app (src/account/service.ts) contra o servidor LOCAL.
 */
import { randomUUID } from 'node:crypto';

import { eq, sql as dsql } from 'drizzle-orm';

import { createAccountService, type AccountService } from '@/account/service';
import { memoryStore } from '@/account/session-store';
import { createSupabaseAuth } from '@/account/supabase-auth';
import type { AuthPort, DeviceCleanup } from '@/account/ports';
import { createTestDatabase } from '@/db/__tests__/test-db';
import { createDoseLogRepository } from '@/db/repositories/dose-logs';
import { createMedicationRepository } from '@/db/repositories/medications';
import { createProfileRepository } from '@/db/repositories/profiles';
import { profiles } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

import { createHttpTransport } from '../http-transport';
import type { PhotoFiles } from '../types';
import { expectStockMatchesDoses } from './checks';
import type { Phone } from './phone';
import { medicationInput, ZONE } from './phone';
import { adminCode, API, codeFromMailpit, PUBLISHABLE, sql } from './server';
import { pending, phoneState, serverState } from './state';
import { doseAt } from './world';

jest.setTimeout(120_000);

interface Cell {
  name: string;
  db: AppDatabase;
  auth: AuthPort;
  service: AccountService;
  files: Map<string, Uint8Array>;
  cleanup: string[];
  people: ReturnType<typeof createProfileRepository>;
  meds: ReturnType<typeof createMedicationRepository>;
  doses: ReturnType<typeof createDoseLogRepository>;
}

const cells: Cell[] = [];

async function cell(name: string): Promise<Cell> {
  const db = await createTestDatabase();
  const auth = createSupabaseAuth({ url: API, publishableKey: PUBLISHABLE, storage: memoryStore(), realtime: false });
  const files = new Map<string, Uint8Array>();
  const cleanup: string[] = [];
  const photos: PhotoFiles = {
    read: async (path) => files.get(path) ?? null,
    write: async (uid, bytes) => {
      const path = `receitas/${name}-${uid}.jpg`;
      files.set(path, bytes);
      return path;
    },
    remove: async (paths) => paths.forEach((path) => files.delete(path)),
  };
  const device: DeviceCleanup = {
    cancelReminders: async () => void cleanup.push('lembretes'),
    deletePhotos: async (inUse) => {
      cleanup.push('fotos');
      for (const path of [...files.keys()]) if (!inUse.includes(path)) files.delete(path);
    },
  };
  const transport = createHttpTransport({ baseUrl: API, publishableKey: PUBLISHABLE, getToken: () => auth.getToken() });
  const service = createAccountService({ db, auth, transport, photos, device, timeZone: () => ZONE });
  const created: Cell = {
    name,
    db,
    auth,
    service,
    files,
    cleanup,
    people: createProfileRepository(db),
    meds: createMedicationRepository(db),
    doses: createDoseLogRepository(db),
  };
  cells.push(created);
  return created;
}

afterAll(async () => {
  for (const c of cells) {
    c.service.dispose();
    c.auth.setForeground(false);
  }
});

/** Ciclos até a fila esvaziar e um ciclo terminar sem erro. */
async function settle(c: Cell, rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    c.service.syncNow();
    await c.service.idle();
    const state = c.service.getState();
    if (state.status === 'signed_in' && state.sync.state === 'idle' && state.sync.pending === 0) return;
  }
  throw new Error(`${c.name}: não estabilizou (${JSON.stringify(c.service.getState())})`);
}

const asPhone = (c: Cell) => ({ name: c.name, db: c.db }) as unknown as Phone;
const uids = (c: Cell) => c.db.select({ uid: profiles.uid }).from(profiles).all().map((p) => p.uid).sort();
const ownerOf = (c: Cell) => c.db.select().from(profiles).where(eq(profiles.isOwner, true)).all();

/** O celular é igual ao servidor em todos os pacientes da conta (e, por isso, igual aos outros celulares). */
function expectSameAsServer(c: Cell, patientUids: string[]): void {
  expect(uids(c)).toEqual([...patientUids].sort());
  for (const uid of patientUids) {
    expect({ cell: c.name, queue: pending(asPhone(c), uid) }).toEqual({ cell: c.name, queue: [] });
    expect({ cell: c.name, ...phoneState(asPhone(c), uid) }).toEqual({ cell: c.name, ...serverState(uid) });
    expectStockMatchesDoses(uid);
  }
}

function tableCounts(db: AppDatabase): Record<string, number> {
  const tables = db
    .all<{ name: string }>(dsql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> '__drizzle_migrations'`)
    .map((t) => t.name);
  return Object.fromEntries(tables.map((name) => [name, db.get<{ n: number }>(dsql.raw(`select count(*) as n from "${name}"`)).n]));
}

it('A envia, B fica igual e sai, C com dados próprios recebe o plano replace', async () => {
  const email = `conta-${randomUUID()}@example.test`;

  // Celular A, sem conta: titular, dependente, remédios e doses.
  const a = await cell('A');
  const ana = a.people.createOwner({ name: 'Ana' });
  const maria = a.people.createDependent({ name: 'Maria', relationship: 'mãe', birthDate: '1950-03-10', color: 'azul' });
  const anaMed = a.meds.create({ ...medicationInput({ name: 'Vitamina D' }), profileId: ana.id });
  const mariaMed = a.meds.create({ ...medicationInput(), profileId: maria.id });
  a.doses.record(mariaMed.id, doseAt(1), 'TAKEN', new Date(), { takenAt: doseAt(1) });
  a.doses.record(mariaMed.id, doseAt(1, 20), 'SKIPPED', new Date(), { note: 'dormiu' });
  a.doses.record(anaMed.id, doseAt(2), 'TAKEN', new Date(), { takenAt: doseAt(2) });

  // Entra com o código que chegou por e-mail.
  await a.service.sendCode(email);
  const planA = await a.service.verifyCode(email, await codeFromMailpit(email));
  expect(planA).toEqual({ kind: 'upload', needsConsent: true, localProfiles: 2, localMedications: 2, accountPatients: 0 });
  await expect(a.service.confirmLogin({ consent: false })).rejects.toMatchObject({ code: 'consent_required' });
  await a.service.confirmLogin({ consent: true });
  await settle(a);
  const patients = [ana.uid, maria.uid];
  expectSameAsServer(a, patients);
  const self = sql<{ id: string }>(
    `select m.patient_id as id from private.self_patients s join public.members m on m.id = s.member_id where m.patient_id in ('${ana.uid}', '${maria.uid}')`,
  );
  expect(self.map((r) => r.id)).toEqual([ana.uid]);

  // Perfil criado com a conta aberta passa a sincronizar sozinho.
  const pedro = a.people.createDependent({ name: 'Pedro', relationship: 'filho' });
  a.service.localChange('profiles', pedro.id);
  await settle(a);
  patients.push(pedro.uid);
  expectSameAsServer(a, patients);

  // Celular B, novo: baixa tudo e o titular é a Ana.
  const b = await cell('B');
  const planB = await b.service.verifyCode(email, await adminCode(email));
  expect(planB).toEqual({ kind: 'download', accountPatients: 3 });
  await b.service.confirmLogin({ consent: false });
  await settle(b);
  expectSameAsServer(b, patients);
  expect(ownerOf(b).map((p) => [p.uid, p.name])).toEqual([[ana.uid, 'Ana']]);

  // B sai: nada a enviar, e o celular fica vazio.
  expect(await b.service.prepareSignOut()).toEqual({ unsent: 0, offline: false });
  await b.service.signOut();
  expect(b.service.getState()).toEqual({ status: 'signed_out' });
  expect(await b.auth.storedUser()).toBeNull();
  expect(b.cleanup).toEqual(['lembretes', 'fotos']);
  expect(Object.values(tableCounts(b.db)).every((n) => n === 0)).toBe(true);
  // Na conta nada mudou.
  expectSameAsServer(a, patients);

  // Celular C, com dados próprios: a conta já tem "eu", então troca os dados dele pelos da conta.
  const c = await cell('C');
  const carla = c.people.createOwner({ name: 'Carla' });
  c.meds.create({ ...medicationInput({ name: 'Dipirona' }), profileId: carla.id });
  const planC = await c.service.verifyCode(email, await adminCode(email));
  expect(planC).toEqual({ kind: 'replace', previousEmail: null, localProfiles: 1, localMedications: 1, accountPatients: 3 });
  await c.service.confirmLogin({ consent: false });
  await settle(c);
  expectSameAsServer(c, patients);
  expect(ownerOf(c).map((p) => p.uid)).toEqual([ana.uid]);
  // Os dados da Carla nunca foram para o servidor.
  expect(sql(`select id from public.patients where id = '${carla.uid}'`)).toEqual([]);
});
