import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import { medications, prescriptions, profiles, syncPatients } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

import { applyPage, hasUnconfirmedRows } from './apply';
import { confirmedPatients, reconcilePatients } from './patients';
import { pushQueue, type PushContext } from './push';
import { OfflineError, ServerError, SignedOutError, type PhotoFiles, type Transport } from './types';

export interface SyncOutcome {
  /** `partial`: algum paciente falhou, os outros foram sincronizados. `error`: o ciclo parou por um erro inesperado. */
  status: 'ok' | 'offline' | 'signed_out' | 'partial' | 'error';
  /** Código do servidor ou mensagem técnica. Nunca contém dado de saúde. */
  error?: string;
}

export interface SyncEngineOptions {
  db: AppDatabase;
  transport: Transport;
  photos: PhotoFiles;
  now?: () => number;
}

export interface SyncEngine {
  /** Nunca lança. */
  sync(): Promise<SyncOutcome>;
}

/** Abaixo disso, a diferença com o relógio do servidor é só imprecisão da medida. */
const CLOCK_TOLERANCE_MS = 3000;

export function createSyncEngine({ db, transport, photos, now = () => Date.now() }: SyncEngineOptions): SyncEngine {
  let offset = 0;
  const clockCorrection = () => {
    const measured = transport.clockOffset();
    // Só troca quando a diferença é real: uma correção que oscila mudaria a ordem dos movimentos entre lotes.
    if (measured != null && Math.abs(measured - offset) > CLOCK_TOLERANCE_MS) offset = Math.round(measured);
    return Math.abs(offset) > CLOCK_TOLERANCE_MS ? offset : 0;
  };
  const context: PushContext = { db, transport, photos, now, clockCorrection };

  async function syncPatient(patientUid: string, listedVersion: number | undefined): Promise<void> {
    let sent = false;
    for (;;) {
      sent = (await pushQueue(context, patientUid)) || sent;
      const state = db.select().from(syncPatients).where(eq(syncPatients.patientUid, patientUid)).get();
      if (!state) return; // excluído, ou recusado na criação
      const { cursor } = state;
      if (!sent && cursor > 0 && cursor === listedVersion && !hasUnconfirmedRows(db, patientUid)) return;

      const page = await transport.pull(patientUid, cursor);
      let outcome;
      try {
        outcome = applyPage(db, patientUid, cursor, page);
      } catch (e) {
        // Banco local e página não combinam: receber tudo de novo no próximo ciclo conserta.
        db.update(syncPatients).set({ cursor: 0 }).where(eq(syncPatients.patientUid, patientUid)).run();
        throw e;
      }
      if (outcome === 'done' || outcome === 'gone') return;
    }
  }

  async function cycle(): Promise<SyncOutcome> {
    let failure: string | undefined;
    let photosBefore: string[] = [];
    try {
      photosBefore = localPhotos(db);
      const confirmed = confirmedPatients(db);
      const remote = await transport.myPatients();
      reconcilePatients(db, confirmed, remote);

      const versions = new Map(remote.map((p) => [p.patient_id, p.version]));
      for (const { uid } of db.select({ uid: syncPatients.patientUid }).from(syncPatients).all()) {
        try {
          await syncPatient(uid, versions.get(uid));
        } catch (e) {
          if (e instanceof OfflineError || e instanceof SignedOutError) throw e;
          failure ??= describe(e);
        }
      }
      await downloadPhotos(db, transport, photos);
    } catch (e) {
      if (e instanceof OfflineError) return { status: 'offline' };
      if (e instanceof SignedOutError) return { status: 'signed_out' };
      failure ??= describe(e);
    } finally {
      // Paciente perdido ou receita excluída por outra pessoa: o arquivo sai junto com os dados.
      try {
        const inUse = new Set(localPhotos(db));
        await photos.remove(photosBefore.filter((uri) => !inUse.has(uri)));
      } catch {
        // Fica para o próximo ciclo: os arquivos continuam fora do banco.
      }
    }
    return failure === undefined ? { status: 'ok' } : { status: 'partial', error: failure };
  }

  /** Nunca rejeita: um erro inesperado vira `{ status: 'error' }` e o próximo ciclo roda normalmente. */
  async function safeCycle(): Promise<SyncOutcome> {
    try {
      return await cycle();
    } catch (e) {
      return { status: 'error', error: describe(e) };
    }
  }

  /** Fim do último ciclo pedido. Nunca rejeita, para o encadeamento não travar. */
  let last: Promise<unknown> = Promise.resolve();
  /** Ciclo que ainda não começou: todos os pedidos feitos até lá cabem nele. */
  let waiting: Promise<SyncOutcome> | null = null;

  return {
    sync() {
      if (waiting) return waiting;
      const next = last.then(() => {
        waiting = null;
        return safeCycle();
      });
      last = next.catch(() => {});
      waiting = next;
      return next;
    },
  };
}

const localPhotos = (db: AppDatabase): string[] =>
  db.select({ uri: prescriptions.photoUri }).from(prescriptions).where(isNotNull(prescriptions.photoUri)).all().map((p) => p.uri!);

/** Baixa as fotos que faltam. Uma falha fica para o próximo ciclo. */
async function downloadPhotos(db: AppDatabase, transport: Transport, photos: PhotoFiles): Promise<void> {
  const synced = db.select({ uid: syncPatients.patientUid }).from(syncPatients);
  const missing = db
    .select({ uid: prescriptions.uid, path: prescriptions.photoPath })
    .from(prescriptions)
    .innerJoin(medications, eq(medications.id, prescriptions.medicationId))
    .innerJoin(profiles, eq(profiles.id, medications.profileId))
    .where(and(isNotNull(prescriptions.photoPath), isNull(prescriptions.photoUri), inArray(profiles.uid, synced)))
    .all();
  for (const { uid, path } of missing) {
    const pending = and(eq(prescriptions.uid, uid), eq(prescriptions.photoPath, path!), isNull(prescriptions.photoUri));
    try {
      const bytes = await transport.downloadPhoto(path!);
      // A receita pode ter sido excluída durante a espera: não deixa o arquivo para trás.
      if (!db.select({ id: prescriptions.id }).from(prescriptions).where(pending).get()) continue;
      const photoUri = await photos.write(uid, bytes);
      db.update(prescriptions).set({ photoUri }).where(pending).run();
    } catch (e) {
      if (e instanceof OfflineError || e instanceof SignedOutError) return; // as outras falhariam igual
    }
  }
}

/** O erro do Drizzle traz os valores gravados na mensagem; a causa traz só o motivo. */
function describe(e: unknown): string {
  if (e instanceof ServerError) return e.code;
  if (!(e instanceof Error)) return 'erro desconhecido';
  if (e.cause instanceof Error) return e.cause.message;
  return e.message.startsWith('Failed query') ? 'falha no banco do aparelho' : e.message;
}
