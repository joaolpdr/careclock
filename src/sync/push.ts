import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import { medications, outbox, prescriptions, profiles, stockMovements, syncEvents, syncPatients, type OutboxRow, type SyncEventKind } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

import { forgetPatient, makeLocal } from './patients';
import { ServerError, type Operation, type OperationResult, type PhotoFiles, type Transport } from './types';

const BATCH = 100;
/** Depois disso, a pessoa registrou sem ver a resposta: conta como feito sem internet. */
const RECENT_MS = 30_000;
/** `created_at` só tem segundos, e movimentos seguidos passam um pouco da hora local. */
const CLOCK_MARGIN_MS = 3000;

export interface PushContext {
  db: AppDatabase;
  transport: Transport;
  photos: PhotoFiles;
  now: () => number;
  /** Quanto somar aos horários deste aparelho, em ms. */
  clockCorrection: () => number;
}

/** Envia a fila do paciente até esvaziar. Devolve se algo foi enviado. */
export async function pushQueue(ctx: PushContext, patientUid: string): Promise<boolean> {
  const { db } = ctx;
  /** Operações de receita com foto já tratadas: o arquivo está no servidor (true) ou não há o que enviar (false). */
  const photoSent = new Map<number, boolean>();
  let sent = false;
  for (;;) {
    const batch = nextBatch(db, patientUid);
    if (!batch.length) return sent;

    const withPhoto = batch.find((row) => photoPathOf(row.operation) && !photoSent.has(row.id));
    if (withPhoto) {
      photoSent.set(withPhoto.id, await sendPhoto(ctx, patientUid, withPhoto.operation));
      continue; // a fila pode ter mudado durante a espera
    }

    const operations = batch.map((row) => toSend(ctx, row, photoSent.get(row.id) ?? false));
    try {
      applyResults(db, patientUid, batch, await send(ctx, batch, operations));
    } catch (e) {
      if (!(e instanceof ServerError)) throw e;
      // O servidor recusou o lote inteiro: uma operação estragada não pode prender a fila para sempre.
      // Uma a uma, só a culpada vira aviso (`rejected`) e sai da fila; as outras seguem.
      for (let i = 0; i < batch.length; i++) {
        let result: OperationResult;
        try {
          [result] = await send(ctx, [batch[i]], [operations[i]]);
        } catch (single) {
          if (!(single instanceof ServerError)) throw single;
          result = { error: single.code };
        }
        applyResults(db, patientUid, [batch[i]], [result]);
      }
    }
    sent = true;
  }
}

/** Marca a tentativa e envia. Lança `ServerError` se o servidor recusar o lote inteiro. */
async function send({ db, transport }: PushContext, rows: OutboxRow[], operations: Operation[]): Promise<OperationResult[]> {
  // Antes do envio: se a resposta se perder, já se sabe que o servidor pode ter recebido.
  db.update(outbox)
    .set({ attempts: sql`${outbox.attempts} + 1` })
    .where(inArray(outbox.id, rows.map((row) => row.id)))
    .run();
  const results = await transport.push(operations);
  if (results.length !== rows.length) throw new Error('O servidor respondeu a um número diferente de operações');
  return results;
}

/** A criação do paciente vai sozinha: sem ela, as fotos e o resto da fila seriam recusados. */
function nextBatch(db: AppDatabase, patientUid: string): OutboxRow[] {
  const rows = db.select().from(outbox).where(eq(outbox.patientUid, patientUid)).orderBy(asc(outbox.id)).limit(BATCH).all();
  return rows[0]?.operation.fn === 'create_patient' ? rows.slice(0, 1) : rows;
}

const photoPathOf = (operation: Operation) => (operation.fn === 'add_prescription' ? operation.args.p_photo_path : null);

/** Falso se a receita deve seguir sem foto: o arquivo se perdeu ou o servidor não o aceita. */
async function sendPhoto({ db, transport, photos }: PushContext, patientUid: string, operation: Operation): Promise<boolean> {
  if (operation.fn !== 'add_prescription' || !operation.args.p_photo_path) return false;
  const { p_id: prescription, p_medication: medication } = operation.args;
  // A pessoa precisa saber: nos outros celulares a receita aparece sem a foto.
  const notSent = () => {
    db.insert(syncEvents).values({ patientUid, kind: 'photo_not_sent', payload: { prescription, medication } }).run();
    return false;
  };
  const local = db.select({ uri: prescriptions.photoUri }).from(prescriptions).where(eq(prescriptions.uid, prescription)).get();
  if (!local) return false; // a receita foi excluída durante a espera: nada a avisar
  // Arquivo ilegível vale como perdido: não pode prender as doses que vêm depois dele na fila.
  const bytes = local.uri ? await photos.read(local.uri).catch(() => null) : null;
  if (!bytes) return notSent();
  try {
    await transport.uploadPhoto(operation.args.p_photo_path, bytes);
    return true;
  } catch (e) {
    // Uma foto que nunca será aceita não pode prender o resto da fila. Ela continua neste aparelho.
    if (e instanceof ServerError) return notSent();
    throw e;
  }
}

/** A operação como o servidor deve recebê-la. A da fila não muda. */
function toSend(ctx: PushContext, row: OutboxRow, photoSent: boolean): Operation {
  const { operation } = row;
  const correction = ctx.clockCorrection();
  const correctClock = (medicationUid: string, clock: number) =>
    correction === 0 || isServerClock(ctx, row, medicationUid, clock, correction) ? clock : clock + correction;
  switch (operation.fn) {
    case 'add_prescription':
      return photoSent ? operation : { ...operation, args: { ...operation.args, p_photo_path: null } };
    case 'add_stock_movement':
      return { ...operation, args: { ...operation.args, p_clock: correctClock(operation.args.p_medication, operation.args.p_clock) } };
    case 'record_dose': {
      const { args } = operation;
      const recent = row.attempts === 0 && ctx.now() - row.createdAt.getTime() < RECENT_MS;
      return {
        ...operation,
        args: {
          ...args,
          p_clock: args.p_clock == null ? null : correctClock(args.p_medication, args.p_clock),
          p_recorded_at: new Date(Date.parse(args.p_recorded_at) + correction).toISOString(),
          p_offline: args.p_offline ?? !recent,
        },
      };
    }
    default:
      return operation;
  }
}

/** Nem todo `p_clock` saiu do relógio do aparelho: o que já está na hora do servidor não pode ser corrigido de novo. */
function isServerClock({ db, now }: PushContext, row: OutboxRow, medicationUid: string, clock: number, correction: number): boolean {
  // Aparelho atrasado: `nextClock` partiu do último movimento recebido, que está à frente da hora local da gravação.
  if (correction > 0 && clock > Math.min(now(), row.createdAt.getTime() + CLOCK_MARGIN_MS)) return true;
  // Dose corrigida: herda o momento do desconto original, que pode ter vindo do servidor.
  return !!db
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .innerJoin(medications, eq(medications.id, stockMovements.medicationId))
    .where(and(eq(medications.uid, medicationUid), eq(stockMovements.clock, clock), isNotNull(stockMovements.version)))
    .get();
}

/** Retira as operações da fila e aplica o efeito de cada resposta, tudo junto. */
function applyResults(db: AppDatabase, patientUid: string, batch: OutboxRow[], results: OperationResult[]): void {
  db.transaction((t) => {
    const tx = t as unknown as AppDatabase;
    const ids = batch.map((row) => row.id);
    // Quem excluiu o paciente durante a espera já tirou estas operações da fila: as respostas não importam mais.
    const queued = new Set(tx.select({ id: outbox.id }).from(outbox).where(inArray(outbox.id, ids)).all().map((row) => row.id));
    tx.delete(outbox).where(inArray(outbox.id, ids)).run();

    const ofPatient = eq(syncPatients.patientUid, patientUid);
    const event = (kind: SyncEventKind, payload: Record<string, unknown>) => tx.insert(syncEvents).values({ patientUid, kind, payload }).run();
    let receiveAll = false;

    batch.forEach(({ id, operation }, i) => {
      if (!queued.has(id)) return;
      const result = results[i];
      const error = 'error' in result ? (result.error as string) : null;
      const status = 'status' in result ? result.status : null;
      const memberUid = 'member_id' in result ? (result.member_id as string) : null;

      if (operation.fn === 'create_patient') {
        if (status === 'ok') {
          tx.update(syncPatients).set({ memberUid }).where(ofPatient).run();
        } else {
          // A conta já tem um "eu": não é uma recusa comum. O titular fica só neste celular, com o aviso próprio,
          // e o serviço da conta não tenta de novo até a pessoa dispensar o aviso.
          if (error === 'self_exists') event('not_started' as SyncEventKind, { name: operation.args.p_data.name, reason: 'self_exists' });
          else event('rejected', { operation, error: error ?? status });
          tx.delete(outbox).where(eq(outbox.patientUid, patientUid)).run();
          tx.delete(syncPatients).where(ofPatient).run();
          // Este identificador já foi gasto no servidor: com um novo, a pessoa pode tentar de novo.
          const profile = tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.uid, patientUid)).get();
          if (error === 'not_found' && profile) makeLocal(tx, profile.id);
        }
        return;
      }
      if ((operation.fn === 'delete_patient' || operation.fn === 'leave_patient') && (status === 'ok' || error === 'not_found')) {
        forgetPatient(tx, patientUid);
        return;
      }
      if (status === 'ok' || status === 'already_resolved') return;

      receiveAll = true;
      if (status === 'already_recorded' || status === 'conflict') event(status, { operation, result });
      else if (status !== 'conflict_open' && status !== 'deleted' && !alreadyGone(operation, error)) {
        event('rejected', { operation, error: error ?? status });
      }
    });
    if (receiveAll) tx.update(syncPatients).set({ cursor: 0 }).where(ofPatient).run();
  });
}

/** Excluir ou desfazer o que não existe mais: o resultado é o que a pessoa queria. */
const alreadyGone = ({ fn }: Operation, error: string | null) =>
  error === 'not_found' && (fn === 'undo_dose' || fn === 'delete_medication' || fn === 'delete_patient' || fn === 'leave_patient');
