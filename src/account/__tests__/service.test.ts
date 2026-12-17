import { sql } from 'drizzle-orm';

import { createTestDatabase } from '@/db/__tests__/test-db';
import { createMedicationRepository } from '@/db/repositories/medications';
import { createProfileRepository } from '@/db/repositories/profiles';
import { createSettingsRepository, SettingKeys } from '@/db/repositories/settings';
import { account, appSettings, outbox, profiles, syncEvents, syncPatients } from '@/db/schema';
import type { AppDatabase } from '@/db/types';
import { FakePhotos, FakeTransport, PATIENT, page, summary } from '@/sync/__tests__/fakes';
import { OfflineError, SignedOutError, type Operation } from '@/sync/types';

import { CLEANUP_KEY, memberName, readAccount, readPendingCleanup } from '../local-data';
import type { AuthPort, AuthUser, DeviceCleanup } from '../ports';
import { createAccountService, LOCAL_WRITE_DELAY_MS, PERIODIC_MS, RETRY_DELAYS_MS, type AccountService } from '../service';
import { AccountError, CONSENT_VERSION } from '../types';

const EMAIL = 'ana@example.test';
const ANA: AuthUser = { id: 'conta-ana', email: EMAIL };

/** Login roteirizado: o código certo é sempre 123456. */
class FakeAuth implements AuthPort {
  stored: AuthUser | null = null;
  user: AuthUser = ANA;
  sent: string[] = [];
  consents: string[] = [];
  signOuts = 0;
  consentOffline = false;
  channels = new Map<string, (version: number) => void>();
  foreground: boolean[] = [];

  async sendCode(email: string) {
    this.sent.push(email);
  }
  async verifyCode(_email: string, code: string) {
    if (code !== '123456') throw new AccountError('wrong_code');
    this.stored = this.user;
    return this.user;
  }
  async storedUser() {
    return this.stored;
  }
  async getToken() {
    return this.stored ? 'token' : null;
  }
  async recordConsent(version: string) {
    if (this.consentOffline) throw new AccountError('offline');
    this.consents.push(version);
  }
  online = true;
  pendingSignOut = false;
  async signOut() {
    this.stored = null;
    this.signOuts += 1;
    if (!this.online) this.pendingSignOut = true;
    return { serverSignedOut: this.online };
  }
  async finishSignOut() {
    if (this.online) this.pendingSignOut = false;
  }
  listen(uid: string, onChanged: (version: number) => void) {
    this.channels.set(uid, onChanged);
    return () => void this.channels.delete(uid);
  }
  setForeground(active: boolean) {
    this.foreground.push(active);
  }
}

class FakeDevice implements DeviceCleanup {
  calls: string[] = [];
  async cancelReminders() {
    this.calls.push('lembretes');
  }
  failPhotos = false;
  inUse: string[][] = [];
  async deletePhotos(inUse: string[]) {
    this.calls.push('fotos');
    this.inUse.push(inUse);
    if (this.failPhotos) throw new Error('disco');
  }
}

let db: AppDatabase;
let auth: FakeAuth;
let net: FakeTransport;
let device: FakeDevice;
let service: AccountService;

beforeEach(async () => {
  jest.useFakeTimers();
  db = await createTestDatabase();
  auth = new FakeAuth();
  net = new FakeTransport();
  net.patients = [];
  echoServer(net);
  device = new FakeDevice();
  service = createAccountService({ db, auth, transport: net, photos: new FakePhotos(), device, timeZone: () => 'America/Sao_Paulo' });
});

afterEach(() => {
  service.dispose();
  jest.useRealTimers();
});

/** Servidor mínimo: guarda os pacientes criados e devolve cada um como foi enviado, sem nada novo. */
function echoServer(transport: FakeTransport) {
  const created = new Map<string, Extract<Operation, { fn: 'create_patient' }>['args']>();
  transport.onPush = (ops) =>
    ops.map((op) => {
      if (op.fn === 'create_patient') {
        created.set(op.args.p_id, op.args);
        transport.patients.push(summary({ patient_id: op.args.p_id, member_id: `m-${op.args.p_id}`, version: 1, is_self: op.args.p_is_self === true }));
      }
      return { status: 'ok' };
    });
  transport.onPull = (id) => {
    const args = created.get(id);
    const base = page({ version: 1, next: 1 });
    return args ? { ...base, patient: { ...base.patient, ...args.p_data, id } } : base;
  };
}

const cycles = () => net.log.filter((l) => l === 'myPatients').length;
const queue = () => db.select().from(outbox).orderBy(outbox.id).all().map((r) => r.operation);
const people = () => createProfileRepository(db);

/** Titular, um dependente e um remédio, sem conta. */
function localData() {
  const owner = people().createOwner({ name: 'Ana' });
  const mother = people().createDependent({ name: 'Maria', relationship: 'mãe' });
  createMedicationRepository(db).create({
    profileId: mother.id,
    name: 'Losartana',
    unit: 'comprimido',
    treatmentType: 'CONTINUOUS',
    prescriptionType: 'SIMPLES',
    startsAt: new Date('2026-12-01T11:00:00Z'),
    schedule: { kind: 'FIXED_TIMES', times: ['08:00'] },
    doseAmount: 1,
    stockQuantity: 30,
  });
  createSettingsRepository(db).set(SettingKeys.healthDataConsentAt, '2026-12-01T10:00:00Z');
  return { owner, mother };
}

async function login(code = '123456') {
  await service.sendCode(EMAIL);
  return service.verifyCode(EMAIL, code);
}

/** Entra e confirma; espera o primeiro ciclo. */
async function signIn(consent = false) {
  await login();
  await service.confirmLogin({ consent });
  await service.idle();
}

describe('plano ao entrar', () => {
  it('celular sem dados: baixa, e o paciente "eu" vira o titular', async () => {
    net.patients = [summary({ is_self: true }), summary({ patient_id: 'outro' })];
    net.onPull = (id) => (id === PATIENT ? page() : page({ patient: { ...page().patient, id: 'outro', name: 'Pedro' } }));
    expect(await login()).toEqual({ kind: 'download', accountPatients: 2 });
    expect(service.getState()).toMatchObject({ status: 'confirming', email: EMAIL });
    expect(net.log).toEqual(['myPatients']); // só a lista, para o plano: nada sincroniza antes de confirmar
    expect(db.select().from(syncPatients).all()).toHaveLength(0);

    net.log = [];
    await service.confirmLogin({ consent: false });
    await service.idle();
    expect(readAccount(db)).toMatchObject({ id: ANA.id, email: EMAIL, consentVersion: null });
    const rows = db.select().from(profiles).all();
    expect(rows.find((p) => p.uid === PATIENT)?.isOwner).toBe(true);
    expect(rows.find((p) => p.uid === 'outro')?.isOwner).toBe(false);
    expect(service.getState()).toMatchObject({ status: 'signed_in', sync: { state: 'idle', pending: 0 } });
  });

  it('celular com dados e conta sem "eu": envia tudo, com aceite', async () => {
    localData();
    expect(await login()).toEqual({ kind: 'upload', needsConsent: true, localProfiles: 2, localMedications: 1, accountPatients: 0 });
    await expect(service.confirmLogin({ consent: false })).rejects.toMatchObject({ code: 'consent_required' });
    expect(queue()).toHaveLength(0);

    net.onPush = () => new Promise(() => {}); // segura o envio para ver a fila
    await service.confirmLogin({ consent: true });
    expect(auth.consents).toEqual([CONSENT_VERSION]);
    expect(readAccount(db)?.consentVersion).toBe(CONSENT_VERSION);
    const creates = queue().filter((op): op is Extract<Operation, { fn: 'create_patient' }> => op.fn === 'create_patient');
    expect(creates.map((op) => [op.args.p_data.name, op.args.p_is_self, op.args.p_display_name])).toEqual([
      ['Ana', true, 'Ana'],
      ['Maria', undefined, 'Ana'],
    ]);
    expect(queue().some((op) => op.fn === 'save_medication')).toBe(true);
  });

  it('aceite sem rede: nada muda e o erro é offline', async () => {
    localData();
    await login();
    auth.consentOffline = true;
    await expect(service.confirmLogin({ consent: true })).rejects.toMatchObject({ code: 'offline' });
    expect(queue()).toHaveLength(0);
    expect(readAccount(db)).toBeUndefined();
    expect(service.getState().status).toBe('confirming');
  });

  it('conta que já criou paciente não pede o aceite de novo', async () => {
    localData();
    net.patients = [summary()];
    expect(await login()).toMatchObject({ kind: 'upload', needsConsent: false, accountPatients: 1 });
  });

  it('conta com "eu": troca os dados deste celular pelos da conta', async () => {
    localData();
    net.patients = [summary({ is_self: true })];
    expect(await login()).toEqual({ kind: 'replace', previousEmail: null, localProfiles: 2, localMedications: 1, accountPatients: 1 });
    await service.confirmLogin({ consent: false });
    await service.idle();
    expect(device.calls).toEqual(['lembretes', 'fotos']);
    const rows = db.select().from(profiles).all();
    expect(rows.map((p) => [p.uid, p.name, p.isOwner])).toEqual([[PATIENT, 'Maria', true]]);
    // As preferências do aparelho ficam: o consentimento LGPD continua dado.
    expect(createSettingsRepository(db).get(SettingKeys.healthDataConsentAt)).toBeDefined();
  });

  it('dados de outra conta: replace com o e-mail anterior', async () => {
    localData();
    db.insert(account).values({ id: 'conta-bia', email: 'bia@example.test', consentVersion: null }).run();
    expect(await login()).toMatchObject({ kind: 'replace', previousEmail: 'bia@example.test' });
  });

  it('mesma conta (sessão vencida): continua de onde parou, sem apagar nem repetir', async () => {
    localData();
    await login();
    await service.confirmLogin({ consent: true });
    await service.idle();
    const before = db.select().from(syncPatients).all();

    net.onMyPatients = () => {
      throw new SignedOutError('vencida');
    };
    service.syncNow();
    await service.idle();
    expect(service.getState()).toMatchObject({ status: 'signed_in', sync: { state: 'signed_out' } });

    net.onMyPatients = () => {};
    net.patients = before.map((p) => summary({ patient_id: p.patientUid, is_self: p.patientUid === people().getOwner()?.uid }));
    expect(await login()).toMatchObject({ kind: 'upload', needsConsent: false });
    await service.confirmLogin({ consent: false });
    expect(device.calls).toEqual([]);
    expect(db.select().from(profiles).all()).toHaveLength(2);
    expect(readAccount(db)?.consentVersion).toBe(CONSENT_VERSION);
  });

  it('cancelar sai sem tocar em nada', async () => {
    const { owner } = localData();
    await login();
    await service.cancelLogin();
    expect(auth.signOuts).toBe(1);
    expect(service.getState()).toEqual({ status: 'signed_out' });
    expect(readAccount(db)).toBeUndefined();
    expect(db.select().from(syncPatients).all()).toHaveLength(0);
    expect(people().get(owner.id)).toBeDefined();
  });

  it('erros do código', async () => {
    await expect(service.sendCode('sem-arroba')).rejects.toMatchObject({ code: 'invalid_email' });
    await service.sendCode(EMAIL);
    await expect(service.verifyCode(EMAIL, '12')).rejects.toMatchObject({ code: 'wrong_code' });
    await expect(service.verifyCode(EMAIL, '654321')).rejects.toMatchObject({ code: 'wrong_code' });
    jest.setSystemTime(Date.now() + 11 * 60_000);
    await expect(service.verifyCode(EMAIL, '654321')).rejects.toMatchObject({ code: 'expired_code' });
  });

  it('sem rede ao ler a conta: desfaz o login e avisa', async () => {
    net.onMyPatients = () => {
      throw new OfflineError('sem rede');
    };
    await expect(login()).rejects.toMatchObject({ code: 'offline' });
    expect(auth.stored).toBeNull();
    expect(service.getState().status).toBe('signed_out');
  });
});

describe('com a conta aberta', () => {
  beforeEach(async () => {
    localData();
    await signIn(true);
    net.log = [];
  });

  it('perfil criado depois do login passa a sincronizar na hora', () => {
    const son = people().createDependent({ name: 'Pedro' });
    service.localChange('profiles', son.id);
    expect(db.select().from(syncPatients).all().map((p) => p.patientUid)).toContain(son.uid);
  });

  it('gravação local: um ciclo 2 s depois, juntando as seguidas', async () => {
    // Ids crescem sempre (AUTOINCREMENT): a próxima linha da fila tem id maior que todas as já vistas.
    const id = db.get<{ seq: number }>(sql`select seq from sqlite_sequence where name = 'outbox'`).seq + 1;
    service.localChange('outbox', id);
    await jest.advanceTimersByTimeAsync(1000);
    service.localChange('outbox', id + 1);
    await jest.advanceTimersByTimeAsync(LOCAL_WRITE_DELAY_MS - 1);
    expect(cycles()).toBe(0);
    await jest.advanceTimersByTimeAsync(1);
    await service.idle();
    expect(cycles()).toBe(1);
    // Linha antiga (envio confirmado, tentativa) não é gravação nova.
    service.localChange('outbox', id);
    await jest.advanceTimersByTimeAsync(LOCAL_WRITE_DELAY_MS);
    expect(cycles()).toBe(1);
  });

  it('nunca dois ciclos ao mesmo tempo: pedidos durante o ciclo viram um só depois', async () => {
    let release!: () => void;
    let running = 0;
    let most = 0;
    net.onMyPatients = async () => {
      running += 1;
      most = Math.max(most, running);
      if (cycles() === 1) await new Promise<void>((r) => (release = r));
      running -= 1;
    };
    service.syncNow();
    await jest.advanceTimersByTimeAsync(0);
    service.syncNow();
    service.syncNow();
    service.syncNow();
    release();
    await service.idle();
    expect(cycles()).toBe(2);
    expect(most).toBe(1);
  });

  it('a cada 5 min com o app aberto; nada em segundo plano', async () => {
    await jest.advanceTimersByTimeAsync(PERIODIC_MS);
    expect(cycles()).toBe(1);
    service.setForeground(false);
    await jest.advanceTimersByTimeAsync(3 * PERIODIC_MS);
    expect(cycles()).toBe(1);
    service.setForeground(true); // voltar ao primeiro plano é gatilho
    await service.idle();
    expect(cycles()).toBe(2);
    expect(auth.foreground.slice(-2)).toEqual([false, true]);
  });

  it('sem rede: 15 s, 30 s, 1 min, 2 min e depois a cada 5 min; outro gatilho tenta na hora', async () => {
    net.onMyPatients = () => {
      throw new OfflineError('sem rede');
    };
    service.syncNow();
    await service.idle();
    expect(service.getState()).toMatchObject({ sync: { state: 'offline' } });
    const at: number[] = [];
    let elapsed = 0;
    while (at.length < 6) {
      await jest.advanceTimersByTimeAsync(1000);
      elapsed += 1000;
      if (cycles() > at.length + 1) at.push(elapsed);
    }
    expect(at).toEqual([15_000, 45_000, 105_000, 225_000, 525_000, 825_000]);
    expect(RETRY_DELAYS_MS).toEqual([15_000, 30_000, 60_000, 120_000, 300_000]);

    service.syncNow();
    await service.idle();
    expect(cycles()).toBe(8);
    net.onMyPatients = () => {};
    service.syncNow();
    await service.idle();
    expect(service.getState()).toMatchObject({ sync: { state: 'idle' } });
    await jest.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
    expect(cycles()).toBe(9); // voltou a rede: só o periódico de 5 min
  });

  it('tempo real: só uma versão maior que o cursor pede ciclo', async () => {
    const [uid] = [...auth.channels.keys()];
    expect(auth.channels.size).toBe(2);
    const cursor = db.select().from(syncPatients).all().find((p) => p.patientUid === uid)!.cursor;
    auth.channels.get(uid)!(cursor);
    await service.idle();
    expect(cycles()).toBe(0);
    auth.channels.get(uid)!(cursor + 1);
    await service.idle();
    expect(cycles()).toBe(1);
  });

  it('sessão vencida: para tudo, não apaga nada e ignora gatilhos', async () => {
    net.onMyPatients = () => {
      throw new SignedOutError('vencida');
    };
    service.syncNow();
    await service.idle();
    expect(service.getState()).toMatchObject({ status: 'signed_in', email: EMAIL, sync: { state: 'signed_out' } });
    expect(auth.channels.size).toBe(0);
    service.syncNow();
    service.setForeground(true);
    await jest.advanceTimersByTimeAsync(PERIODIC_MS * 2);
    expect(cycles()).toBe(1);
    expect(db.select().from(profiles).all()).toHaveLength(2);
  });

  it('pending = tamanho da fila', async () => {
    net.onMyPatients = () => {
      throw new OfflineError('sem rede');
    };
    people().update(people().getOwner()!.id, { name: 'Ana Maria' });
    service.syncNow();
    await service.idle();
    expect(service.getState()).toMatchObject({ sync: { state: 'offline', pending: queue().length } });
    expect(queue().length).toBeGreaterThan(0);
  });
});

describe('sair', () => {
  it('tenta um ciclo, conta o que não foi, e apaga tudo do celular', async () => {
    localData();
    net.onPush = () => {
      throw new OfflineError('sem rede');
    };
    await signIn(true);
    const unsent = queue().length;
    expect(unsent).toBeGreaterThan(0);
    expect(await service.prepareSignOut()).toEqual({ unsent, offline: true });

    expect(await service.signOut()).toEqual({ cleaned: true, serverSignedOut: true });
    expect(device.calls).toEqual(['lembretes', 'fotos']);
    expect(auth.stored).toBeNull();
    expect(service.getState()).toEqual({ status: 'signed_out' });
    const tables = db
      .all<{ name: string }>(sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> '__drizzle_migrations'`)
      .map((t) => t.name);
    for (const name of tables) expect([name, db.get<{ n: number }>(sql.raw(`select count(*) as n from "${name}"`)).n]).toEqual([name, 0]);
    expect(db.get<{ n: number }>(sql`select count(*) as n from __drizzle_migrations`).n).toBeGreaterThan(0);

    // Depois de sair, nada roda sozinho.
    net.log = [];
    await jest.advanceTimersByTimeAsync(PERIODIC_MS * 2);
    expect(cycles()).toBe(0);
  });

  it('espera o ciclo em andamento antes de apagar', async () => {
    localData();
    await signIn(true);
    let release!: () => void;
    net.onMyPatients = () => new Promise<void>((r) => (release = r));
    service.syncNow();
    await jest.advanceTimersByTimeAsync(0);
    const out = service.signOut();
    await jest.advanceTimersByTimeAsync(0);
    expect(db.select().from(profiles).all()).toHaveLength(2);
    release();
    await out;
    expect(db.select().from(profiles).all()).toHaveLength(0);
  });
});

describe('abrir o app', () => {
  it('conta guardada com sessão: sincroniza; sem sessão: "Entre de novo"', async () => {
    localData();
    await signIn(true);
    service.dispose();

    const again = () =>
      createAccountService({ db, auth, transport: net, photos: new FakePhotos(), device, timeZone: () => 'America/Sao_Paulo' });
    net.log = [];
    const reopened = again();
    await reopened.start();
    await reopened.idle();
    expect(cycles()).toBe(1);
    expect(reopened.getState()).toMatchObject({ status: 'signed_in', sync: { state: 'idle' } });
    reopened.dispose();

    auth.stored = null;
    const lost = again();
    await lost.start();
    expect(lost.getState()).toMatchObject({ status: 'signed_in', sync: { state: 'signed_out' } });
    lost.dispose();
  });

  it('sessão sem plano confirmado (app fechou no meio) é descartada', async () => {
    auth.stored = ANA;
    await service.start();
    expect(auth.stored).toBeNull();
    expect(service.getState()).toEqual({ status: 'signed_out' });
  });
});

describe('revisão de 15/12', () => {
  it('B1: erro inesperado no ciclo vira "error" e o próximo gatilho funciona', async () => {
    localData();
    await signIn(true);
    net.onMyPatients = () => {
      throw new Error('quebrou');
    };
    service.syncNow();
    await service.idle();
    expect(service.getState()).toMatchObject({ sync: { state: 'error' } });
    net.onMyPatients = () => {};
    service.syncNow();
    await service.idle();
    expect(service.getState()).toMatchObject({ sync: { state: 'idle' } });
  });

  it('B1: um erro dentro do serviço depois do ciclo não deixa "Enviando…" preso', async () => {
    localData();
    await signIn(true);
    const original = db.select.bind(db);
    let broken = true;
    // A conta da fila (depois do ciclo) falha uma vez.
    jest.spyOn(db, 'select').mockImplementation(((...args: unknown[]) => {
      const query = (original as (...a: unknown[]) => unknown)(...args) as { from: (t: unknown) => unknown };
      const from = query.from.bind(query);
      query.from = (table: unknown) => {
        if (table === outbox && broken && net.log.length > 0) {
          broken = false;
          throw new Error('banco');
        }
        return from(table);
      };
      return query;
    }) as never);
    net.log = [];
    service.syncNow();
    await service.idle();
    jest.restoreAllMocks();
    expect(service.getState()).toMatchObject({ sync: { state: 'error' } });
    service.syncNow();
    await service.idle();
    expect(service.getState()).toMatchObject({ sync: { state: 'idle' } });
  });

  it('B2: perfil criado durante a confirmação sobe ao confirmar; falha vira aviso', async () => {
    net.patients = [summary({ is_self: true })];
    await login();
    const son = people().createDependent({ name: 'Pedro' });
    service.localChange('profiles', son.id); // ainda confirmando: nada acontece
    expect(db.select().from(syncPatients).all()).toHaveLength(0);
    await service.confirmLogin({ consent: true });
    await service.idle();
    expect(db.select().from(syncPatients).all().map((p) => p.patientUid)).toContain(son.uid);

    // Nome longo demais: não começa, e a tela Atenção recebe o aviso.
    const long = people().createDependent({ name: 'x'.repeat(200) });
    service.localChange('profiles', long.id);
    expect(db.select().from(syncEvents).all()).toMatchObject([{ patientUid: long.uid, kind: 'not_started', payload: { reason: 'invalid_data' } }]);
    service.syncNow();
    await service.idle();
    expect(db.select().from(syncEvents).all()).toHaveLength(1); // não repete o aviso
  });

  it('B2: nunca cria um segundo "eu": titular local fica só aqui, com aviso', async () => {
    net.patients = [summary({ is_self: true })];
    net.onPull = () => page();
    await login();
    const owner = people().createOwner({ name: 'Ana' }); // criado durante a confirmação
    await service.confirmLogin({ consent: true });
    await service.idle();
    expect(db.select().from(syncPatients).all().map((p) => p.patientUid)).not.toContain(owner.uid);
    expect(queue().some((op) => op.fn === 'create_patient')).toBe(false);
    expect(db.select().from(syncEvents).all()).toMatchObject([{ patientUid: owner.uid, kind: 'not_started', payload: { reason: 'self_exists' } }]);
  });

  it('B2: criação recusada não é tentada de novo até o aviso ser dispensado', async () => {
    localData();
    await login();
    net.onPush = (ops) => ops.map(() => ({ error: 'invalid' }));
    await service.confirmLogin({ consent: true });
    await service.idle();
    expect(db.select().from(syncPatients).all()).toHaveLength(0);
    const rejected = db.select().from(syncEvents).all();
    expect(rejected.length).toBe(2);
    net.log = [];
    service.syncNow();
    await service.idle();
    expect(net.log.filter((l) => l === 'push')).toHaveLength(0);
  });

  it('self_exists do servidor: titular fica local com o aviso próprio, sem repetir', async () => {
    localData();
    await login();
    net.onPush = (ops) => ops.map((o) => (o.fn === 'create_patient' && o.args.p_is_self ? { error: 'self_exists' } : { status: 'ok' }));
    await service.confirmLogin({ consent: true });
    await service.idle();
    const owner = people().getOwner()!;
    expect(db.select().from(syncPatients).all().map((p) => p.patientUid)).not.toContain(owner.uid);
    expect(db.select().from(syncEvents).all()).toMatchObject([{ patientUid: owner.uid, kind: 'not_started', payload: { reason: 'self_exists' } }]);
    net.log = [];
    service.syncNow();
    await service.idle();
    expect(net.log.filter((l) => l.startsWith('push'))).toHaveLength(0);
  });

  it('memberName nunca usa o e-mail', () => {
    expect(memberName(db)).toBe('Cuidador');
    people().createOwner({ name: 'Ana' });
    expect(memberName(db)).toBe('Ana');
  });

  it('B6: toque duplo apaga uma vez; gravação depois da conferência impede a saída', async () => {
    localData();
    await signIn(true);
    await service.prepareSignOut();
    people().update(people().getOwner()!.id, { name: 'Ana Maria' }); // nova operação na fila
    await expect(service.signOut()).rejects.toMatchObject({ code: 'unsent_changed' });
    expect(db.select().from(profiles).all()).toHaveLength(2);

    // B7: depois da falha, os gatilhos voltam.
    net.log = [];
    await jest.advanceTimersByTimeAsync(PERIODIC_MS);
    await service.idle();
    expect(cycles()).toBeGreaterThan(0);

    await service.prepareSignOut();
    const [a, b] = [service.signOut(), service.signOut()];
    expect(a).toBe(b);
    await a;
    expect(device.calls).toEqual(['lembretes', 'fotos']);
  });

  it('B6: sem internet a sessão fica para encerrar depois; foto que não saiu é tentada ao abrir', async () => {
    localData();
    await signIn(true);
    auth.online = false;
    device.failPhotos = true;
    expect(await service.signOut()).toEqual({ cleaned: false, serverSignedOut: false });
    expect(auth.pendingSignOut).toBe(true);
    expect(readPendingCleanup(db)).toEqual({ photos: true, reminders: false });

    service.dispose();
    auth.online = true;
    device.failPhotos = false;
    device.calls = [];
    const reopened = createAccountService({ db, auth, transport: net, photos: new FakePhotos(), device, timeZone: () => 'America/Sao_Paulo' });
    await reopened.start();
    expect(device.calls).toEqual(['fotos']);
    expect(db.select().from(appSettings).all().some((r) => r.key === CLEANUP_KEY)).toBe(false);
    expect(auth.pendingSignOut).toBe(false);
    reopened.dispose();
  });

  it('B9: nenhum ciclo antes de conferir a sessão guardada', async () => {
    localData();
    await signIn(true);
    service.dispose();
    let release!: (u: AuthUser | null) => void;
    auth.storedUser = () => new Promise((r) => (release = r));
    const reopened = createAccountService({ db, auth, transport: net, photos: new FakePhotos(), device, timeZone: () => 'America/Sao_Paulo' });
    net.log = [];
    const started = reopened.start();
    await jest.advanceTimersByTimeAsync(0);
    reopened.setForeground(true);
    reopened.syncNow();
    reopened.localChange('outbox', 10_000);
    await jest.advanceTimersByTimeAsync(LOCAL_WRITE_DELAY_MS);
    expect(cycles()).toBe(0);
    release({ id: 'conta-bia', email: 'bia@example.test' }); // sessão de outra conta
    await started;
    await reopened.idle();
    expect(cycles()).toBe(0);
    expect(reopened.getState()).toMatchObject({ sync: { state: 'signed_out' } });
    reopened.dispose();
  });

  it('B10: trocar os dados só apaga o celular quando o resto deu certo', async () => {
    localData();
    net.patients = [summary({ is_self: true })];
    await login();
    jest.spyOn(db, 'transaction').mockImplementationOnce(() => {
      throw new Error('disco cheio');
    });
    await expect(service.confirmLogin({ consent: false })).rejects.toMatchObject({ code: 'unknown' });
    jest.restoreAllMocks();
    expect(db.select().from(profiles).all()).toHaveLength(2);
    expect(device.calls).toEqual([]);
    expect(service.getState().status).toBe('confirming');
  });
});
