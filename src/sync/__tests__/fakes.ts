import { eq } from 'drizzle-orm';

import { createTestDatabase } from '@/db/__tests__/test-db';
import { medications, outbox, profiles, stockMovements, syncPatients } from '@/db/schema';
import { refreshStock } from '@/db/stock';
import type { AppDatabase } from '@/db/types';

import type {
  ChangesPage,
  Operation,
  OperationResult,
  PhotoFiles,
  RemoteDose,
  RemoteMedication,
  RemoteMovement,
  RemotePatientSummary,
  RemotePrescription,
  Transport,
} from '../types';

export const PATIENT = '11111111-1111-4111-8111-111111111111';
export const MED = '22222222-2222-4222-8222-222222222222';
export const ME = '33333333-3333-4333-8333-333333333333';
export const AT = '2026-12-10T23:00:00+00:00';

export const page = (over: Partial<ChangesPage> = {}): ChangesPage => ({
  patient: {
    id: PATIENT,
    name: 'Maria',
    relationship: null,
    birth_date: null,
    color: null,
    time_zone: 'America/Sao_Paulo',
    version: over.version ?? 10,
    created_at: '2026-12-01T10:00:00.5+00:00',
  },
  version: 10,
  next: 10,
  done: true,
  members: [],
  medications: [],
  prescriptions: [],
  dose_records: [],
  dose_conflicts: [],
  stock_movements: [],
  tombstones: [],
  ...over,
});

export const remoteMed = (over: Partial<RemoteMedication> = {}): RemoteMedication => ({
  id: MED,
  patient_id: PATIENT,
  version: 2,
  name: 'Losartana',
  active_ingredient: null,
  catalog_id: null,
  strength: null,
  unit: 'comprimido',
  treatment_type: 'CONTINUOUS',
  prescription_type: 'SIMPLES',
  starts_at: '2026-12-01T11:00:00+00:00',
  duration_days: null,
  schedule_kind: 'FIXED_TIMES',
  schedule_times: ['08:00', '20:00'],
  interval_hours: null,
  dose_amount: 1,
  units_per_package: 30,
  low_stock_lead_days: 7,
  renewal_lead_days: 7,
  instructions: null,
  archived: false,
  ended_on: null,
  created_at: '2026-12-01T10:00:00.123456+00:00',
  ...over,
});

export const remoteDose = (id: string, over: Partial<RemoteDose> = {}): RemoteDose => ({
  id,
  patient_id: PATIENT,
  medication_id: MED,
  version: 5,
  dose_key: '2026-12-10T20:00',
  scheduled_at: AT,
  status: 'TAKEN',
  amount: 1,
  taken_at: AT,
  note: null,
  recorded_at: AT,
  recorded_by: ME,
  stock_applied: true,
  stock_clock: 2000,
  ...over,
});

export const remoteMovement = (id: string, over: Partial<RemoteMovement> = {}): RemoteMovement => ({
  id,
  patient_id: PATIENT,
  medication_id: MED,
  version: 4,
  kind: 'COUNT',
  amount: 10,
  clock: 1000,
  created_at: AT,
  ...over,
});

export const remotePrescription = (id: string, over: Partial<RemotePrescription> = {}): RemotePrescription => ({
  id,
  patient_id: PATIENT,
  medication_id: MED,
  version: 6,
  issued_on: '2026-12-01',
  validity_days: 180,
  prescriber: null,
  photo_path: null,
  created_at: AT,
  created_by: ME,
  ...over,
});

export const summary = (over: Partial<RemotePatientSummary> = {}): RemotePatientSummary => ({
  patient_id: PATIENT,
  member_id: ME,
  role: 'PRINCIPAL',
  version: 10,
  ...over,
});

/** Servidor roteirizado. Cada campo pode ser trocado pelo teste; `log` guarda a ordem das chamadas. */
export class FakeTransport implements Transport {
  log: string[] = [];
  pushed: Operation[][] = [];
  patients: RemotePatientSummary[] = [summary()];
  offset: number | null = 0;

  onMyPatients: () => unknown = () => {};
  onPush: (operations: Operation[]) => OperationResult[] | Promise<OperationResult[]> = (ops) => ops.map(() => ({ status: 'ok' }));
  onPull: (patientId: string, after: number) => ChangesPage | Promise<ChangesPage> = () => page();
  onUpload: (path: string, bytes: Uint8Array) => unknown = () => {};
  onDownload: (path: string) => Uint8Array | Promise<Uint8Array> = () => new Uint8Array([1]);

  async myPatients() {
    this.log.push('myPatients');
    await this.onMyPatients();
    return this.patients;
  }
  async push(operations: Operation[]) {
    this.log.push(`push ${operations.length}`);
    this.pushed.push(operations);
    return this.onPush(operations);
  }
  async pull(patientId: string, after: number) {
    this.log.push(`pull ${after}`);
    return this.onPull(patientId, after);
  }
  async uploadPhoto(path: string, bytes: Uint8Array) {
    this.log.push(`upload ${path}`);
    await this.onUpload(path, bytes);
  }
  async downloadPhoto(path: string) {
    this.log.push(`download ${path}`);
    return this.onDownload(path);
  }
  clockOffset = () => this.offset;
}

export class FakePhotos implements PhotoFiles {
  files = new Map<string, Uint8Array>();
  async read(path: string) {
    return this.files.get(path) ?? null;
  }
  async write(uid: string, bytes: Uint8Array) {
    const path = `receitas/${uid}.jpg`;
    this.files.set(path, bytes);
    return path;
  }
  async remove(paths: string[]) {
    for (const path of paths) this.files.delete(path);
  }
}

/** Banco com um paciente já confirmado, um remédio e 10 comprimidos contados. */
export async function syncedDatabase({ cursor = 10, isOwner = false } = {}) {
  const db = await createTestDatabase();
  const { id: profileId } = db.insert(profiles).values({ uid: PATIENT, name: 'Maria', isOwner, timeZone: 'America/Sao_Paulo' }).returning().get();
  db.insert(syncPatients).values({ patientUid: PATIENT, memberUid: ME, role: 'PRINCIPAL', cursor }).run();
  const { id: medicationId } = db
    .insert(medications)
    .values({
      uid: MED,
      profileId,
      name: 'Losartana',
      unit: 'comprimido',
      treatmentType: 'CONTINUOUS',
      prescriptionType: 'SIMPLES',
      startsAt: new Date('2026-12-01T11:00:00Z'),
      scheduleKind: 'FIXED_TIMES',
      scheduleTimes: ['08:00', '20:00'],
      doseAmount: 1,
      timeZone: 'America/Sao_Paulo',
      version: 2,
    })
    .returning()
    .get();
  db.insert(stockMovements).values({ uid: 'contagem', medicationId, kind: 'COUNT', amount: 10, clock: 1000, version: 3 }).run();
  refreshStock(db, medicationId);
  return { db, profileId, medicationId };
}

export const queueOf = (db: AppDatabase) => db.select().from(outbox).orderBy(outbox.id).all();
export const put = (db: AppDatabase, ...operations: Operation[]) => {
  for (const operation of operations) db.insert(outbox).values({ patientUid: PATIENT, operation, createdAt: new Date() }).run();
};
export const cursorOf = (db: AppDatabase) => db.select().from(syncPatients).where(eq(syncPatients.patientUid, PATIENT)).get()?.cursor;

export const op = {
  rename: (name: string): Operation => ({ fn: 'update_patient', args: { p_patient: PATIENT, p_data: { name } } }),
  purchase: (clock = 5000): Operation => ({
    fn: 'add_stock_movement',
    args: { p_id: 'compra', p_medication: MED, p_kind: 'PURCHASE', p_amount: 5, p_clock: clock },
  }),
  dose: (over: object = {}): Operation => ({
    fn: 'record_dose',
    args: {
      p_id: 'dose',
      p_medication: MED,
      p_scheduled_at: AT,
      p_status: 'TAKEN',
      p_amount: 1,
      p_taken_at: AT,
      p_note: 'com água',
      p_recorded_at: '2026-12-10T23:00:00.000Z',
      p_movement_id: 'mov',
      p_clock: 2000,
      ...over,
    },
  }),
  undo: (): Operation => ({ fn: 'undo_dose', args: { p_record: 'dose', p_movement_id: 'estorno' } }),
  prescription: (id = 'receita', photo = true): Operation => ({
    fn: 'add_prescription',
    args: { p_id: id, p_medication: MED, p_issued_on: '2026-12-01', p_validity_days: 180, p_prescriber: null, p_photo_path: photo ? `${PATIENT}/${id}.jpg` : null },
  }),
  create: (): Operation => ({
    fn: 'create_patient',
    args: { p_id: PATIENT, p_display_name: 'João', p_data: { name: 'Maria', relationship: null, birth_date: null, color: null, time_zone: 'America/Sao_Paulo' } },
  }),
  remove: (): Operation => ({ fn: 'delete_patient', args: { p_patient: PATIENT } }),
  leave: (): Operation => ({ fn: 'leave_patient', args: { p_patient: PATIENT } }),
  removeMed: (): Operation => ({ fn: 'delete_medication', args: { p_id: MED } }),
};
