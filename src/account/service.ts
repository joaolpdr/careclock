import { and, asc, desc, eq, gt, isNotNull, max, or, sql } from 'drizzle-orm';

import { account, outbox, profiles, syncEvents, syncPatients, type ProfileRow, type SyncEventKind } from '@/db/schema';
import type { AppDatabase } from '@/db/types';
import { createSyncEngine, type SyncOutcome } from '@/sync/engine';
import { startSync } from '@/sync/share';
import { OfflineError, type PhotoFiles, type SyncNoticeKind, type Transport } from '@/sync/types';

import {
  hasMedications,
  hasServerSelf,
  localCounts,
  memberName,
  pendingOperations,
  photosInUse,
  readAccount,
  readPendingCleanup,
  setConsentVersion,
  unsyncedProfiles,
  wipeLocalData,
  wipeTables,
  writePendingCleanup,
} from './local-data';
import type { AuthPort, AuthUser, DeviceCleanup } from './ports';
import {
  AccountError,
  CONSENT_VERSION,
  type AccountState,
  type LoginPlan,
  type SignOutCheck,
  type SignOutResult,
  type SyncStatus,
} from './types';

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
  /** A sessão guardada já foi conferida contra a conta deste celular (`start`) ou acabou de ser criada (login). */
  let verified = false;
  /** Maior `id` da fila quando `prepareSignOut` contou o que falta enviar. */
  let signOutMark: number | null = null;
  let signingOut: Promise<SignOutResult> | null = null;
  let confirmingLogin: Promise<void> | null = null;
  /** Um ciclo já leu a lista da conta nesta sessão: só então se sabe se ela já tem um "eu". */
  let listed = false;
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

  const canSync = () => state.status === 'signed_in' && verified && !sessionLost && !stopped;

  // Ciclos ----------------------------------------------------------------------

  function afterCycle(outcome: SyncOutcome): void {
    const patch: Partial<SyncStatus> = { pending: pendingOperations(db) };
    switch (outcome.status) {
      case 'ok':
      case 'partial':
        listed = true;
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
      case 'error':
        patch.state = 'error';
        break;
    }
    publishSync(patch);
    refreshChannels();
  }

  /** Nunca rejeita: qualquer erro vira o estado `error`, e o próximo gatilho funciona. */
  async function loop(): Promise<SyncOutcome | null> {
    let outcome: SyncOutcome | null = null;
    let swept = false;
    do {
      again = false;
      try {
        publishSync({ state: 'syncing' });
        outcome = await engine.sync();
        afterCycle(outcome);
        // Perfil que ficou de fora (criado durante o login, início que falhou…): entra agora, com mais um ciclo para subir.
        if (startPendingProfiles() && !swept) {
          swept = true;
          again = true;
        }
      } catch (e) {
        outcome = { status: 'error', error: e instanceof Error ? e.message : 'erro desconhecido' };
        try {
          publishSync({ state: 'error' });
        } catch {
          // nada mais a fazer: o próximo gatilho tenta de novo
        }
      }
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
    const current = loop()
      .catch(() => null)
      .finally(() => {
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

  /** Depois de uma saída ou confirmação que falhou: tempo real, timer e gravações voltam a valer. */
  function resumeTriggers(): void {
    stopped = false;
    try {
      load();
      refreshChannels();
    } catch {
      // banco indisponível: o próximo gatilho tenta de novo
    }
    void request();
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

  /** Aviso para a tela Atenção. Um só por perfil e tipo: repetir só atualiza. */
  function notice(patientUid: string, kind: SyncNoticeKind, payload: Record<string, unknown>): void {
    const same = and(eq(syncEvents.patientUid, patientUid), eq(syncEvents.kind, kind as SyncEventKind));
    if (db.select({ id: syncEvents.id }).from(syncEvents).where(same).get()) db.update(syncEvents).set({ payload }).where(same).run();
    else db.insert(syncEvents).values({ patientUid, kind: kind as SyncEventKind, payload }).run();
  }

  /** O servidor recusou a criação (ou a conta já tem um "eu") e a pessoa ainda não dispensou o aviso: não tenta de novo sozinho. */
  function creationRejected(patientUid: string): boolean {
    return !!db
      .select({ id: syncEvents.id })
      .from(syncEvents)
      .where(
        and(
          eq(syncEvents.patientUid, patientUid),
          or(
            and(eq(syncEvents.kind, 'rejected'), sql`json_extract(${syncEvents.payload}, '$.operation.fn') = 'create_patient'`),
            and(eq(syncEvents.kind, 'not_started' as SyncEventKind), sql`json_extract(${syncEvents.payload}, '$.reason') = 'self_exists'`),
          ),
        ),
      )
      .get();
  }

  /**
   * Todo perfil deste celular sem `sync_patients`, com a conta aberta e o aceite conhecido, começa a sincronizar.
   * Roda ao fim de cada ciclo, ao confirmar o login e quando um perfil é criado. Devolve se começou algum.
   * Nunca cria um segundo "eu": se a conta já tem um, o titular local fica só neste celular, com aviso.
   */
  function startPendingProfiles(): boolean {
    if (!canSync() || !consentKnown()) return false;
    const pending = unsyncedProfiles(db);
    if (!pending.length) return false;
    const name = memberName(db);
    const serverSelf = hasServerSelf(db);
    let started = false;
    for (const profile of pending) {
      if (creationRejected(profile.uid)) continue;
      if (profile.isOwner && !listed) continue; // espera o ciclo dizer se a conta já tem um "eu"
      if (profile.isOwner && serverSelf) {
        notice(profile.uid, 'not_started', { name: profile.name, reason: 'self_exists' });
        continue;
      }
      started = startProfile(profile, name) || started;
    }
    return started;
  }

  function startProfile(profile: ProfileRow, name: string): boolean {
    try {
      startSync(db, profile.id, name, timeZone());
      db.delete(syncEvents)
        .where(and(eq(syncEvents.patientUid, profile.uid), eq(syncEvents.kind, 'not_started')))
        .run();
      return true;
    } catch (e) {
      // Fica só no banco do aparelho, para a tela: a mensagem pode trazer o nome de um remédio.
      try {
        notice(profile.uid, 'not_started', { name: profile.name, reason: 'invalid_data', detail: e instanceof Error ? e.message : null });
      } catch {
        // perfil excluído durante a tentativa
      }
      console.warn('Conta: um perfil não pôde começar a sincronizar');
      return false;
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

  /** Um toque duplo não confirma duas vezes. */
  function confirmLogin(options: { consent: boolean }): Promise<void> {
    confirmingLogin ??= doConfirmLogin(options).finally(() => {
      confirmingLogin = null;
    });
    return confirmingLogin;
  }

  async function doConfirmLogin({ consent }: { consent: boolean }): Promise<void> {
    if (state.status !== 'confirming' || !pendingLogin) throw new AccountError('unknown', 'Nenhum login para confirmar');
    const { user, plan, resume } = pendingLogin;
    if (((plan.kind === 'upload' && plan.needsConsent) || (plan.kind === 'download' && plan.accountPatients === 0)) && !consent) throw new AccountError('consent_required');
    if (consent) await auth.recordConsent(CONSENT_VERSION);

    stopped = true;
    stopTimers();
    try {
      if (running) await running;
      const previous = readAccount(db);
      const consentVersion = consent ? CONSENT_VERSION : resume ? (previous?.consentVersion ?? null) : null;
      // Uma transação só: ou o celular continua como estava, ou já está com a conta nova (B10).
      // Fotos e lembretes saem só depois, quando o banco já mudou.
      db.transaction((t) => {
        const tx = t as unknown as AppDatabase;
        if (plan.kind === 'replace') wipeTables(tx, KEEP_ON_REPLACE);
        if (!resume || !previous || plan.kind === 'replace') {
          tx.delete(account).run();
          tx.insert(account).values({ id: user.id, email: user.email, consentVersion }).run();
        } else if (consent) {
          setConsentVersion(tx, user.id, CONSENT_VERSION);
        }
        if (plan.kind === 'upload') {
          const name = memberName(tx);
          // Titular primeiro: ele é o paciente "eu" da conta.
          const all = tx.select({ id: profiles.id }).from(profiles).orderBy(desc(profiles.isOwner), asc(profiles.id)).all();
          for (const { id } of all) startSync(tx, id, name, timeZone());
        }
      });
    } catch (e) {
      resumeTriggers();
      if (e instanceof AccountError) throw e;
      // Dado que o servidor recusaria (ex.: nome longo demais): a mensagem diz qual remédio corrigir.
      throw new AccountError('unknown', e instanceof Error ? e.message : undefined);
    }
    if (plan.kind === 'replace') await cleanDevice();

    pendingLogin = null;
    codeSentAt = null;
    sessionLost = false;
    stopped = false;
    verified = true;
    listed = false;
    failures = 0;
    sync = { state: 'idle', pending: 0, lastSyncedAt: null };
    load();
    // Perfil criado enquanto o plano esperava confirmação também sobe.
    startPendingProfiles();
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

  async function prepareSignOut(): Promise<SignOutCheck> {
    if (canSync()) await request();
    signOutMark = db.select({ id: max(outbox.id) }).from(outbox).get()?.id ?? 0;
    return { unsent: pendingOperations(db), offline: sync.state === 'offline' };
  }

  /**
   * Fotos e lembretes, depois de o banco já estar limpo. Falha não interrompe: fica marcada
   * (`account_cleanup_pending`) e é tentada de novo ao abrir o app. Devolve se tudo saiu.
   */
  async function cleanDevice(): Promise<boolean> {
    const failed = { reminders: false, photos: false };
    await device.cancelReminders().catch(() => {
      failed.reminders = true;
      console.warn('Conta: não foi possível cancelar os lembretes');
    });
    await device.deletePhotos(photosInUse(db)).catch(() => {
      failed.photos = true;
      console.warn('Conta: não foi possível apagar as fotos');
    });
    try {
      writePendingCleanup(db, failed);
    } catch {
      // sem o marcador, a próxima abertura não sabe: segue mesmo assim
    }
    return !failed.reminders && !failed.photos;
  }

  /** Abriu o app depois de uma limpeza que falhou: tenta de novo sem tocar no que é novo. */
  async function retryCleanup(): Promise<void> {
    const pending = readPendingCleanup(db);
    if (!pending) return;
    const next = { ...pending };
    if (pending.reminders) {
      // Com remédios cadastrados, a agenda de lembretes já se acerta sozinha (os avisos antigos saem).
      if (hasMedications(db)) next.reminders = false;
      else next.reminders = !(await device.cancelReminders().then(() => true, () => false));
    }
    // Só as fotos que nenhuma receita usa: as novas ficam.
    if (pending.photos) next.photos = !(await device.deletePhotos(photosInUse(db)).then(() => true, () => false));
    writePendingCleanup(db, next);
  }

  /** Um toque duplo não apaga duas vezes. `unsent` só é conferido se `prepareSignOut` rodou antes. */
  function signOut(): Promise<SignOutResult> {
    signingOut ??= doSignOut().finally(() => {
      signingOut = null;
    });
    return signingOut;
  }

  async function doSignOut(): Promise<SignOutResult> {
    stopped = true;
    stopTimers();
    refreshChannels();
    try {
      if (running) await running;
      // Gravação feita depois da conferência (ex.: "Tomei" na notificação): não some em silêncio.
      if (signOutMark !== null && db.select({ id: outbox.id }).from(outbox).where(gt(outbox.id, signOutMark)).get()) {
        throw new AccountError('unsent_changed');
      }
      // Primeiro o banco, numa transação: as fotos de receitas ainda em uso nunca somem antes dos dados.
      wipeLocalData(db);
    } catch (e) {
      resumeTriggers();
      throw e instanceof AccountError ? e : new AccountError('unknown', e instanceof Error ? e.message : undefined);
    }
    const cleaned = await cleanDevice();
    const { serverSignedOut } = await auth.signOut().catch(() => ({ serverSignedOut: false }));
    pendingLogin = null;
    sessionLost = false;
    signOutMark = null;
    listed = false;
    failures = 0;
    sync = { state: 'idle', pending: 0, lastSyncedAt: null };
    stopped = false;
    load();
    return { cleaned, serverSignedOut };
  }

  // Gatilhos (o AccountRunner chama) ----------------------------------------------------

  /** Abriu o app: confere a sessão guardada e só então libera os ciclos (B9). */
  async function start(): Promise<void> {
    load();
    void auth.finishSignOut().catch(() => {});
    await retryCleanup().catch(() => console.warn('Conta: não foi possível terminar a limpeza anterior'));
    const user = await auth.storedUser();
    const row = readAccount(db);
    if (!row) {
      // Código aceito e plano nunca confirmado (o app fechou no meio): a sessão sobrou.
      if (user && state.status !== 'confirming') await auth.signOut().catch(() => {});
      return;
    }
    sessionLost = !user || user.id !== row.id;
    verified = true;
    load();
    auth.setForeground(foreground);
    void request();
  }

  function setForeground(active: boolean): void {
    foreground = active;
    auth.setForeground(active);
    if (active) {
      void auth.finishSignOut().catch(() => {});
      void request();
    }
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
      startPendingProfiles();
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
