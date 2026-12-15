import { and, asc, desc, eq, isNotNull, max } from 'drizzle-orm';

import { account, outbox, profiles, syncPatients } from '@/db/schema';
import type { AppDatabase } from '@/db/types';
import { createSyncEngine, type SyncOutcome } from '@/sync/engine';
import { startSync } from '@/sync/share';
import { OfflineError, type PhotoFiles, type Transport } from '@/sync/types';

import { localCounts, memberName, pendingOperations, readAccount, setConsentVersion, wipeLocalData } from './local-data';
import type { AuthPort, AuthUser, DeviceCleanup } from './ports';
import { AccountError, CONSENT_VERSION, type AccountState, type LoginPlan, type SyncStatus } from './types';

/** Sem rede: 15 s, 30 s, 1 min, 2 min e depois a cada 5 min (docs/CONTA.md, item 4). */
export const RETRY_DELAYS_MS = [15_000, 30_000, 60_000, 120_000, 300_000];
/** Ciclo periódico com o app aberto. */
export const PERIODIC_MS = 5 * 60_000;
/** Espera depois de uma gravação local: várias mudanças seguidas vão num ciclo só. */
export const LOCAL_WRITE_DELAY_MS = 2_000;
/** Validade do código enviado por e-mail. */
const CODE_VALIDITY_MS = 10 * 60_000;

/** Tabelas que o plano `replace` não apaga: preferências do aparelho (consentimento LGPD, tolerância…). */
const KEEP_ON_REPLACE = ['app_settings'];

export interface AccountServiceOptions {
  db: AppDatabase;
  auth: AuthPort;
  transport: Transport;
  photos: PhotoFiles;
  device: DeviceCleanup;
  /** Fuso do aparelho, para fixar nos pacientes que passam a sincronizar. */
  timeZone: () => string;
  now?: () => number;
}

export type AccountService = ReturnType<typeof createAccountService>;

interface PendingLogin {
  user: AuthUser;
  plan: LoginPlan;
  /** Mesma conta que já estava neste celular (sessão vencida): continua de onde parou. */
  resume: boolean;
}

const SIGNED_OUT: AccountState = { status: 'signed_out' };

export function createAccountService({ db, auth, transport, photos, device, timeZone, now = () => Date.now() }: AccountServiceOptions) {
  const engine = createSyncEngine({ db, transport, photos, now });

  let state: AccountState = SIGNED_OUT;
  let loaded = false;
  const listeners = new Set<() => void>();

  let pendingLogin: PendingLogin | null = null;
  let codeSentAt: number | null = null;
  /** O servidor recusou o login e a renovação falhou: nada sincroniza até entrar de novo. */
  let sessionLost = false;
  /** Saindo da conta ou trocando os dados: nenhum ciclo novo começa. */
  let stopped = false;
  let foreground = true;

  let running: Promise<SyncOutcome | null> | null = null;
  let again = false;
  let failures = 0;
  let nextTimer: ReturnType<typeof setTimeout> | undefined;
  let writeTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingTimer: ReturnType<typeof setTimeout> | undefined;
  let sync: SyncStatus = { state: 'idle', pending: 0, lastSyncedAt: null };
  /** Maiores `id` já vistos: só linhas novas contam como "gravação local" ou "perfil criado". */
  const seen = { outbox: 0, profiles: 0 };
  const channels = new Map<string, () => void>();

  // Estado ----------------------------------------------------------------------

  function emit(next: AccountState): void {
    state = next;
    for (const listener of listeners) listener();
  }

  function publishSync(patch: Partial<SyncStatus>): void {
    sync = { ...sync, ...patch };
    if (state.status === 'signed_in') emit({ status: 'signed_in', email: state.email, sync });
  }

  /** Lê do banco quem é a conta deste celular. Lança se o banco ainda não foi aberto (migrations). */
  function load(): void {
    const row = readAccount(db);
    if (pendingLogin) {
      loaded = true;
      return; // plano esperando confirmação: o estado continua `confirming`
    }
    seen.outbox = db.select({ id: max(outbox.id) }).from(outbox).get()?.id ?? 0;
    seen.profiles = db.select({ id: max(profiles.id) }).from(profiles).get()?.id ?? 0;
    loaded = true;
    if (!row) {
      emit(SIGNED_OUT);
      return;
    }
    const syncState = sessionLost ? 'signed_out' : sync.state === 'signed_out' ? 'idle' : sync.state;
    sync = { ...sync, pending: pendingOperations(db), state: syncState };
    emit({ status: 'signed_in', email: row.email, sync });
  }

  function snapshot(): AccountState {
    if (!loaded) {
      try {
        load();
      } catch {
        return SIGNED_OUT; // banco ainda sem as migrations: o AccountRunner carrega depois
      }
    }
    return state;
  }

  const canSync = () => state.status === 'signed_in' && !sessionLost && !stopped;

  // Ciclos ----------------------------------------------------------------------

  function afterCycle(outcome: SyncOutcome): void {
    const patch: Partial<SyncStatus> = { pending: pendingOperations(db) };
    switch (outcome.status) {
      case 'ok':
      case 'partial':
        failures = 0;
        patch.state = outcome.status === 'ok' ? 'idle' : 'error';
        patch.lastSyncedAt = now();
        break;
      case 'offline':
        failures += 1;
        patch.state = 'offline';
        break;
      case 'signed_out':
        sessionLost = true;
        patch.state = 'signed_out';
        break;
    }
    publishSync(patch);
    refreshChannels();
  }

  async function loop(): Promise<SyncOutcome | null> {
    let outcome: SyncOutcome | null = null;
    do {
      again = false;
      publishSync({ state: 'syncing' });
      outcome = await engine.sync();
      afterCycle(outcome);
    } while (again && canSync());
    return outcome;
  }

  /** Pede um ciclo agora. Durante um ciclo, marca "de novo": roda um só depois dele. */
  function request(): Promise<SyncOutcome | null> {
    if (!canSync()) return running ?? Promise.resolve(null);
    clearTimeout(nextTimer);
    if (running) {
      again = true;
      return running;
    }
    const current = loop().finally(() => {
      running = null;
      scheduleNext();
    });
    running = current;
    return current;
  }

  function scheduleNext(): void {
    clearTimeout(nextTimer);
    if (!canSync() || !foreground) return;
    const delay = sync.state === 'offline' ? RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1] : PERIODIC_MS;
    nextTimer = setTimeout(() => void request(), delay);
  }

  function stopTimers(): void {
    for (const timer of [nextTimer, writeTimer, pendingTimer]) clearTimeout(timer);
  }

  /** Um canal de tempo real por paciente sincronizado. */
  function refreshChannels(): void {
    const wanted = canSync() ? new Set(db.select({ uid: syncPatients.patientUid }).from(syncPatients).all().map((p) => p.uid)) : new Set<string>();
    for (const [uid, stop] of channels) {
      if (wanted.has(uid)) continue;
      stop();
      channels.delete(uid);
    }
    for (const uid of wanted) {
      if (channels.has(uid)) continue;
      channels.set(
        uid,
        auth.listen(uid, (version) => {
          const cursor = db.select({ cursor: syncPatients.cursor }).from(syncPatients).where(eq(syncPatients.patientUid, uid)).get()?.cursor;
          if (cursor === undefined || version > cursor) void request();
        }),
      );
    }
  }

  // Perfis criados com a conta aberta ------------------------------------------------

  /** O servidor só aceita `create_patient` depois do aceite (docs/CONTA.md, item 1). */
  function consentKnown(): boolean {
    if (readAccount(db)?.consentVersion) return true;
    // Já houve paciente criado por esta conta: o aceite existe no servidor.
    return !!db
      .select({ uid: syncPatients.patientUid })
      .from(syncPatients)
      .where(and(eq(syncPatients.role, 'PRINCIPAL'), isNotNull(syncPatients.memberUid)))
      .get();
  }

  function startProfile(profileId: number): void {
    if (state.status !== 'signed_in' || stopped || !consentKnown()) return;
    try {
      startSync(db, profileId, memberName(db, state.email), timeZone());
    } catch {
      // Sem detalhes no registro: a mensagem pode trazer o nome de um remédio.
      console.warn('Conta: um perfil novo não pôde começar a sincronizar');
    }
  }

  // Interface ---------------------------------------------------------------------

  async function sendCode(email: string): Promise<void> {
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new AccountError('invalid_email');
    if (state.status === 'signed_in' && !sessionLost) throw new AccountError('unknown', 'Já há uma conta aberta');
    await auth.sendCode(clean);
    codeSentAt = now();
  }

  async function verifyCode(email: string, code: string): Promise<LoginPlan> {
    const clean = email.trim().toLowerCase();
    if (state.status === 'signed_in' && !sessionLost) throw new AccountError('unknown', 'Já há uma conta aberta');
    if (!/^\d{6}$/.test(code.trim())) throw new AccountError('wrong_code');
    let user: AuthUser;
    try {
      user = await auth.verifyCode(clean, code.trim());
    } catch (e) {
      const late = codeSentAt !== null && now() - codeSentAt > CODE_VALIDITY_MS;
      if (e instanceof AccountError && e.code === 'wrong_code' && late) throw new AccountError('expired_code');
      throw e;
    }

    let remote;
    try {
      remote = await transport.myPatients();
    } catch (e) {
      // Sem o plano não dá para continuar; o código já foi gasto, então pede outro.
      await auth.signOut().catch(() => {});
      throw e instanceof OfflineError ? new AccountError('offline') : new AccountError('unknown', 'Falha ao ler a conta');
    }

    const previous = readAccount(db);
    const local = localCounts(db);
    const accountPatients = remote.length;
    const resume = previous?.id === user.id;
    let plan: LoginPlan;
    if (resume) {
      // Mesma conta, sessão vencida: nada é apagado nem enviado de novo; o ciclo continua de onde parou.
      plan = { kind: 'upload', needsConsent: false, localProfiles: local.profiles, localMedications: local.medications, accountPatients };
    } else if (local.profiles === 0) {
      plan = { kind: 'download', accountPatients };
    } else if (previous || remote.some((p) => p.is_self)) {
      plan = { kind: 'replace', previousEmail: previous?.email ?? null, localProfiles: local.profiles, localMedications: local.medications, accountPatients };
    } else {
      // Quem já criou um paciente na conta já aceitou: `create_patient` exige o aceite.
      const accepted = remote.some((p) => p.role === 'PRINCIPAL');
      plan = { kind: 'upload', needsConsent: !accepted, localProfiles: local.profiles, localMedications: local.medications, accountPatients };
    }
    pendingLogin = { user, plan, resume };
    emit({ status: 'confirming', email: user.email, plan });
    return plan;
  }

  async function confirmLogin({ consent }: { consent: boolean }): Promise<void> {
    if (state.status !== 'confirming' || !pendingLogin) throw new AccountError('unknown', 'Nenhum login para confirmar');
    const { user, plan, resume } = pendingLogin;
    if (((plan.kind === 'upload' && plan.needsConsent) || (plan.kind === 'download' && plan.accountPatients === 0)) && !consent) throw new AccountError('consent_required');
    if (consent) await auth.recordConsent(CONSENT_VERSION);

    stopped = true;
    try {
      if (running) await running;
      if (plan.kind === 'replace') await clearDevice(KEEP_ON_REPLACE);
      const previous = readAccount(db);
      const consentVersion = consent ? CONSENT_VERSION : resume ? (previous?.consentVersion ?? null) : null;
      db.transaction((t) => {
        const tx = t as unknown as AppDatabase;
        if (!resume || !previous) {
          tx.delete(account).run();
          tx.insert(account).values({ id: user.id, email: user.email, consentVersion }).run();
        } else if (consent) {
          setConsentVersion(tx, user.id, CONSENT_VERSION);
        }
        if (plan.kind === 'upload') {
          const name = memberName(tx, user.email);
          // Titular primeiro: ele é o paciente "eu" da conta.
          const all = tx.select({ id: profiles.id }).from(profiles).orderBy(desc(profiles.isOwner), asc(profiles.id)).all();
          for (const { id } of all) startSync(tx, id, name, timeZone());
        }
      });
    } catch (e) {
      stopped = false;
      if (e instanceof AccountError) throw e;
      // Dado que o servidor recusaria (ex.: nome longo demais): a mensagem diz qual remédio corrigir.
      throw new AccountError('unknown', e instanceof Error ? e.message : undefined);
    }

    pendingLogin = null;
    codeSentAt = null;
    sessionLost = false;
    stopped = false;
    failures = 0;
    sync = { state: 'idle', pending: 0, lastSyncedAt: null };
    load();
    void request();
  }

  async function cancelLogin(): Promise<void> {
    if (state.status !== 'confirming') return;
    pendingLogin = null;
    await auth.signOut().catch(() => {});
    load();
  }

  function syncNow(): void {
    if (sessionLost) return;
    void request();
  }

  async function prepareSignOut(): Promise<{ unsent: number }> {
    if (canSync()) await request();
    return { unsent: pendingOperations(db) };
  }

  /** Apaga deste celular tudo o que é da pessoa: lembretes, fotos e o banco (menos `keep`). */
  async function clearDevice(keep: string[] = []): Promise<void> {
    await device.cancelReminders().catch(() => console.warn('Conta: não foi possível cancelar os lembretes'));
    await device.deleteAllPhotos().catch(() => console.warn('Conta: não foi possível apagar as fotos'));
    wipeLocalData(db, keep);
    // A tela de lembretes pode ter agendado algo entre o cancelamento e a limpeza do banco.
    await device.cancelReminders().catch(() => {});
  }

  async function signOut(): Promise<void> {
    stopped = true;
    stopTimers();
    refreshChannels();
    try {
      if (running) await running;
      await clearDevice();
    } catch (e) {
      stopped = false;
      load();
      throw new AccountError('unknown', e instanceof Error ? e.message : undefined);
    }
    await auth.signOut().catch(() => {});
    pendingLogin = null;
    sessionLost = false;
    failures = 0;
    sync = { state: 'idle', pending: 0, lastSyncedAt: null };
    stopped = false;
    load();
  }

  // Gatilhos (o AccountRunner chama) ----------------------------------------------------

  /** Abriu o app: confere a sessão guardada e roda um ciclo. */
  async function start(): Promise<void> {
    load();
    const user = await auth.storedUser();
    const row = readAccount(db);
    if (!row) {
      // Código aceito e plano nunca confirmado (o app fechou no meio): a sessão sobrou.
      if (user && state.status !== 'confirming') await auth.signOut().catch(() => {});
      return;
    }
    sessionLost = !user || user.id !== row.id;
    load();
    auth.setForeground(foreground);
    void request();
  }

  function setForeground(active: boolean): void {
    foreground = active;
    auth.setForeground(active);
    if (active) void request();
    else clearTimeout(nextTimer);
  }

  /** Uma linha do banco local mudou (`rowId` da linha). */
  function localChange(table: string, rowId: number): void {
    if (table === 'outbox') {
      if (rowId <= seen.outbox) return; // envio confirmado ou tentativa: não é gravação nova
      seen.outbox = rowId;
      clearTimeout(pendingTimer);
      pendingTimer = setTimeout(() => publishSync({ pending: pendingOperations(db) }), 0);
      if (!canSync()) return;
      clearTimeout(writeTimer);
      writeTimer = setTimeout(() => void request(), LOCAL_WRITE_DELAY_MS);
    } else if (table === 'profiles') {
      if (rowId <= seen.profiles) return;
      seen.profiles = rowId;
      startProfile(rowId);
    }
  }

  function dispose(): void {
    stopTimers();
    for (const stop of channels.values()) stop();
    channels.clear();
  }

  return {
    getState: snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    sendCode,
    verifyCode,
    confirmLogin,
    cancelLogin,
    syncNow,
    prepareSignOut,
    signOut,
    start,
    setForeground,
    localChange,
    dispose,
    /** Para testes: espera o ciclo em andamento (se houver). */
    idle: () => running ?? Promise.resolve(null),
  };
}
