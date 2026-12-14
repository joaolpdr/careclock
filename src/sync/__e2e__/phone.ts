import { eq, sql } from 'drizzle-orm';

import { createTestDatabase } from '@/db/__tests__/test-db';
import { createDoseLogRepository, type RecordDetails } from '@/db/repositories/dose-logs';
import { createMedicationRepository, type MedicationInput } from '@/db/repositories/medications';
import { createPrescriptionRepository } from '@/db/repositories/prescriptions';
import { createProfileRepository } from '@/db/repositories/profiles';
import { doseConflicts, doseLogs, medications, outbox, profiles, syncEvents, syncPatients, type DoseStatus, type MedicationRow } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

import { createSyncEngine } from '../engine';
import { createHttpTransport } from '../http-transport';
import { enqueue } from '../outbox';
import { startSync } from '../share';
import type { PhotoFiles } from '../types';
import { withSkew } from './clock';
import { FaultyTransport } from './faulty-transport';
import { API, PUBLISHABLE, type Account } from './server';

export const ZONE = 'America/Sao_Paulo';

export const medicationInput = (over: Partial<MedicationInput> = {}): Omit<MedicationInput, 'profileId'> => ({
  name: 'Losartana',
  unit: 'comprimido',
  treatmentType: 'CONTINUOUS',
  prescriptionType: 'SIMPLES',
  startsAt: new Date('2026-12-01T11:00:00Z'),
  schedule: { kind: 'FIXED_TIMES', times: ['08:00', '20:00'] },
  doseAmount: 1,
  stockQuantity: 30,
  ...over,
});

/** Um registro de dose feito neste celular. No fim, ninguém pode ter sumido em silêncio (garantia 2). */
export interface RecordedDose {
  phone: string;
  patientUid: string;
  medicationUid: string;
  uid: string;
}

/**
 * Um celular: banco próprio, os repositórios e o motor do app, e uma rede que falha quando o teste manda.
 * Remédios e pacientes são sempre indicados por `uid`, porque o `id` numérico muda de um aparelho para outro.
 */
export class Phone {
  readonly profiles;
  readonly meds;
  readonly rx;
  readonly doses;
  readonly net: FaultyTransport;
  /** Arquivos de foto deste aparelho. */
  readonly files = new Map<string, Uint8Array>();
  readonly recorded: RecordedDose[] = [];
  /** Registros que alguém desfez (ou corrigiu) neste celular. */
  readonly undone = new Set<string>();
  /** Quanto o relógio está adiantado (positivo) ou atrasado, em ms. */
  skew = 0;
  private readonly engine;

  private constructor(
    readonly name: string,
    readonly account: Account,
    readonly db: AppDatabase,
  ) {
    this.profiles = createProfileRepository(db);
    this.meds = createMedicationRepository(db);
    this.rx = createPrescriptionRepository(db);
    this.doses = createDoseLogRepository(db);
    this.net = new FaultyTransport(createHttpTransport({ baseUrl: API, publishableKey: PUBLISHABLE, getToken: async () => account.token }));
    const photos: PhotoFiles = {
      read: async (path) => this.files.get(path) ?? null,
      write: async (uid, bytes) => {
        const path = `receitas/${this.name}-${uid}.jpg`;
        this.files.set(path, bytes);
        return path;
      },
      remove: async (paths) => paths.forEach((path) => this.files.delete(path)),
    };
    this.engine = createSyncEngine({ db, transport: this.net, photos });
  }

  static async create(name: string, account: Account): Promise<Phone> {
    return new Phone(name, account, await createTestDatabase());
  }

  /** Faz algo com o relógio deste celular. */
  run<T>(action: () => T): T {
    return withSkew(this.skew, action);
  }

  sync() {
    return this.run(() => this.engine.sync());
  }

  share(patientUid: string) {
    this.run(() => startSync(this.db, this.patient(patientUid).id, this.account.name, ZONE));
  }

  // Procurar --------------------------------------------------------------------

  patient(uid: string) {
    const row = this.db.select().from(profiles).where(eq(profiles.uid, uid)).get();
    if (!row) throw new Error(`${this.name}: paciente ${uid} não está neste celular`);
    return row;
  }

  hasPatient = (uid: string) => !!this.db.select().from(profiles).where(eq(profiles.uid, uid)).get();

  med(uid: string): MedicationRow {
    const row = this.db.select().from(medications).where(eq(medications.uid, uid)).get();
    if (!row) throw new Error(`${this.name}: remédio ${uid} não está neste celular`);
    return row;
  }

  hasMed = (uid: string) => !!this.db.select().from(medications).where(eq(medications.uid, uid)).get();
  stock = (medUid: string) => this.med(medUid).stockQuantity;
  logs = (medUid: string) => this.db.select().from(doseLogs).where(eq(doseLogs.medicationId, this.med(medUid).id)).all();
  conflicts = () => this.db.select().from(doseConflicts).all();
  events = () => this.db.select().from(syncEvents).all();
  queue = () => this.db.select().from(outbox).orderBy(outbox.id).all();
  syncRows = () => this.db.select().from(syncPatients).all();

  private patientUidOf(medUid: string): string {
    return this.profiles.get(this.med(medUid).profileId)!.uid;
  }

  // Agir (sempre pelos repositórios do app) -------------------------------------

  addPatient(name = 'Maria'): string {
    return this.run(() => this.profiles.createDependent({ name, relationship: 'mãe', birthDate: '1950-03-10', color: 'azul' }).uid);
  }

  editPatient(uid: string, input: Parameters<typeof this.profiles.update>[1]): void {
    this.run(() => this.profiles.update(this.patient(uid).id, input));
  }

  removePatient(uid: string): void {
    this.run(() => this.profiles.remove(this.patient(uid).id));
  }

  addMed(patientUid: string, over: Partial<MedicationInput> = {}): string {
    return this.run(() => this.meds.create({ ...medicationInput(over), profileId: this.patient(patientUid).id }).uid);
  }

  editMed(uid: string, input: Partial<MedicationInput>): void {
    this.run(() => this.meds.update(this.med(uid).id, input));
  }

  removeMed(uid: string): void {
    this.run(() => this.meds.remove(this.med(uid).id));
  }

  buy(medUid: string, quantity: number): void {
    this.run(() => this.meds.addStock(this.med(medUid).id, quantity));
  }

  count(medUid: string, quantity: number): void {
    this.editMed(medUid, { stockQuantity: quantity });
  }

  addRx(medUid: string, issuedOn = '2026-12-01', photo?: Uint8Array): string {
    const photoUri = photo ? `receitas/${this.name}-${this.files.size}.jpg` : null;
    if (photo && photoUri) this.files.set(photoUri, photo);
    return this.run(() => this.rx.add({ medicationId: this.med(medUid).id, issuedOn, validityDays: 180, prescriber: 'Dra. Teste', photoUri }).uid);
  }

  private record(medUid: string, at: Date, status: DoseStatus, details: RecordDetails): string {
    const patientUid = this.patientUidOf(medUid);
    const before = new Set(this.logs(medUid).map((l) => l.uid));
    const log = this.run(() => this.doses.record(this.med(medUid).id, at, status, new Date(), details));
    const after = new Set(this.logs(medUid).map((l) => l.uid));
    for (const uid of before) if (!after.has(uid)) this.undone.add(uid);
    this.recorded.push({ phone: this.name, patientUid, medicationUid: medUid, uid: log.uid });
    return log.uid;
  }

  /** Registra a dose (ou corrige a que já existe). Devolve o `uid` do registro. */
  take(medUid: string, at: Date, takenAt: Date = at): string {
    return this.record(medUid, at, 'TAKEN', { takenAt });
  }

  skip(medUid: string, at: Date, note: string | null = null): string {
    return this.record(medUid, at, 'SKIPPED', { note });
  }

  undo(medUid: string, at: Date): void {
    const before = this.logs(medUid).map((l) => l.uid);
    this.run(() => this.doses.undo(this.med(medUid).id, at));
    const after = new Set(this.logs(medUid).map((l) => l.uid));
    for (const uid of before) if (!after.has(uid)) this.undone.add(uid);
  }

  /** Decide um conflito. O contrato não define um repositório para isto: a operação entra direto na fila. */
  resolve(conflictUid: string, resolution: 'KEEP_FIRST' | 'USE_SECOND' | 'BOTH'): void {
    const conflict = this.conflicts().find((c) => c.uid === conflictUid);
    if (!conflict) throw new Error(`${this.name}: conflito ${conflictUid} não está neste celular`);
    const patientUid = this.profiles.get(this.meds.get(conflict.medicationId)!.profileId)!.uid;
    this.run(() =>
      this.db.transaction((tx) =>
        enqueue(tx as unknown as AppDatabase, patientUid, { fn: 'resolve_conflict', args: { p_conflict: conflictUid, p_resolution: resolution } }),
      ),
    );
  }

  /** Passa tempo sem internet: o que está na fila deixa de ser recente (mais de 30 s). */
  waitOffline(ms = 60_000): void {
    this.db.update(outbox).set({ createdAt: sql`${outbox.createdAt} - ${ms}` }).run();
  }
}
