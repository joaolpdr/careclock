/** Formatos trocados com o servidor. Contratos: docs/SERVIDOR.md e docs/SINCRONIZADOR.md. */

export type Role = 'PRINCIPAL' | 'CAREGIVER';

export interface PatientData {
  name: string;
  relationship: string | null;
  birth_date: string | null;
  color: string | null;
  time_zone: string;
}

/** Colunas de conteúdo do remédio, no formato do servidor. */
export interface MedicationData {
  name: string;
  active_ingredient: string | null;
  catalog_id: string | null;
  strength: string | null;
  unit: string;
  treatment_type: string;
  prescription_type: string;
  starts_at: string;
  duration_days: number | null;
  schedule_kind: string;
  schedule_times: string[] | null;
  interval_hours: number | null;
  dose_amount: number;
  units_per_package: number | null;
  low_stock_lead_days: number;
  renewal_lead_days: number;
  instructions: string | null;
  archived: boolean;
  ended_on: string | null;
}

/** Uma operação da fila: o nome da função do servidor e os argumentos dela. */
export type Operation =
  | {
      fn: 'create_patient';
      /** `p_is_self` só vai (e só como verdadeiro) no perfil titular: cada conta tem um paciente "eu". */
      args: { p_id: string; p_display_name: string; p_data: PatientData; p_is_self?: true };
    }
  | { fn: 'update_patient'; args: { p_patient: string; p_data: Partial<PatientData> } }
  | { fn: 'delete_patient'; args: { p_patient: string } }
  | { fn: 'leave_patient'; args: { p_patient: string } }
  | { fn: 'save_medication'; args: { p_patient: string; p_id: string; p_data: Partial<MedicationData> } }
  | { fn: 'delete_medication'; args: { p_id: string } }
  | {
      fn: 'add_prescription';
      args: {
        p_id: string;
        p_medication: string;
        p_issued_on: string;
        p_validity_days: number;
        p_prescriber: string | null;
        p_photo_path: string | null;
      };
    }
  | { fn: 'add_stock_movement'; args: { p_id: string; p_medication: string; p_kind: 'COUNT' | 'PURCHASE'; p_amount: number; p_clock: number } }
  | {
      fn: 'record_dose';
      args: {
        p_id: string;
        p_medication: string;
        p_scheduled_at: string;
        p_status: 'TAKEN' | 'SKIPPED';
        p_amount: number;
        p_taken_at: string | null;
        p_note: string | null;
        p_recorded_at: string;
        p_movement_id: string | null;
        p_clock: number | null;
        /** Ausente na fila = o sincronizador decide na hora de enviar. */
        p_offline?: boolean;
      };
    }
  | { fn: 'undo_dose'; args: { p_record: string; p_movement_id: string } }
  | { fn: 'resolve_conflict'; args: { p_conflict: string; p_resolution: 'KEEP_FIRST' | 'USE_SECOND' | 'BOTH' } };

/** Resposta de uma operação: o resultado da função ou `{ error }` quando ela recusou. */
export type OperationResult = { status: string; [key: string]: unknown } | { error: string };

export interface RemotePatientSummary {
  patient_id: string;
  member_id: string;
  role: Role;
  version: number;
  /** O paciente é a própria pessoa da conta. Ausente em servidores antigos = falso. */
  is_self?: boolean;
}

interface RemoteRow {
  id: string;
  patient_id: string;
  version: number;
}

export interface RemotePatient extends PatientData {
  id: string;
  version: number;
  created_at: string;
}

export interface RemoteMember extends RemoteRow {
  /** A conta (`user_id`) não sai pela API: cuidadores se identificam pelo `id` (member_id). */
  role: Role;
  display_name: string;
  joined_at: string;
  removed_at: string | null;
}

export interface RemoteMedication extends RemoteRow, MedicationData {
  created_at: string;
}

export interface RemotePrescription extends RemoteRow {
  medication_id: string;
  issued_on: string;
  validity_days: number;
  prescriber: string | null;
  photo_path: string | null;
  created_at: string;
  created_by: string;
}

export interface RemoteDose extends RemoteRow {
  medication_id: string;
  dose_key: string;
  scheduled_at: string;
  status: 'TAKEN' | 'SKIPPED';
  amount: number;
  taken_at: string | null;
  note: string | null;
  recorded_at: string;
  recorded_by: string;
  stock_applied: boolean;
  stock_clock: number | null;
}

export interface RemoteConflict extends RemoteRow {
  medication_id: string;
  dose_record_id: string;
  status: 'TAKEN' | 'SKIPPED';
  amount: number;
  taken_at: string | null;
  note: string | null;
  recorded_at: string;
  recorded_by: string;
  resolution: 'KEEP_FIRST' | 'USE_SECOND' | 'BOTH' | null;
  replaced: Record<string, unknown> | null;
  resolved_by: string | null;
  resolved_at: string | null;
}

export interface RemoteMovement extends RemoteRow {
  medication_id: string;
  kind: 'COUNT' | 'PURCHASE' | 'DOSE';
  amount: number;
  clock: number;
  created_at: string;
}

export interface RemoteTombstone extends RemoteRow {
  kind: 'medication' | 'prescription' | 'dose_record' | 'dose_conflict';
}

export interface ChangesPage {
  patient: RemotePatient;
  version: number;
  next: number;
  done: boolean;
  members: RemoteMember[];
  medications: RemoteMedication[];
  prescriptions: RemotePrescription[];
  dose_records: RemoteDose[];
  dose_conflicts: RemoteConflict[];
  stock_movements: RemoteMovement[];
  tombstones: RemoteTombstone[];
}

/**
 * Tipos de aviso em `sync_events`. Além dos do banco (`SyncEventKind` em src/db/schema.ts):
 * - `photo_not_sent`: a receita subiu sem a foto (arquivo perdido ou recusado). Payload: `{ prescription, medication }` (uids).
 * - `not_started`: um perfil deste celular não pôde começar a sincronizar. Payload: `{ name, reason }`.
 * A coluna é texto livre: não precisa de migration.
 */
export type SyncNoticeKind = 'already_recorded' | 'conflict' | 'rejected' | 'access_lost' | 'photo_not_sent' | 'not_started';

/** Falha de transporte: nada se sabe sobre o que o servidor fez. Tenta de novo depois. */
export class OfflineError extends Error {}
/** O login venceu ou não existe: só volta a sincronizar depois de entrar de novo. */
export class SignedOutError extends Error {}
/** O servidor respondeu com um código do contrato (`not_found`, `forbidden`, `invalid`…). */
export class ServerError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Porta de rede. A de verdade usa HTTP; os testes a embrulham para simular quedas. */
export interface Transport {
  myPatients(): Promise<RemotePatientSummary[]>;
  push(operations: Operation[]): Promise<OperationResult[]>;
  pull(patientId: string, after: number): Promise<ChangesPage>;
  /** Foto já enviada antes conta como sucesso. */
  uploadPhoto(path: string, bytes: Uint8Array): Promise<void>;
  downloadPhoto(path: string): Promise<Uint8Array>;
  /** Hora do servidor menos a do aparelho, em ms, medida na última resposta. Nulo antes da primeira. */
  clockOffset(): number | null;
}

/** Porta dos arquivos de foto do aparelho. */
export interface PhotoFiles {
  /** Nulo se o arquivo não existe mais. */
  read(localPath: string): Promise<Uint8Array | null>;
  /** Grava e devolve o caminho relativo a guardar em `photoUri`. */
  write(prescriptionUid: string, bytes: Uint8Array): Promise<string>;
  /** Apaga os arquivos. Um que não existe mais não é erro. */
  remove(localPaths: string[]): Promise<void>;
}
