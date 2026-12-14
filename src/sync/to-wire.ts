import type { DoseLogRow, MedicationRow, PrescriptionRow, ProfileRow, StockMovementRow } from '@/db/schema';

import type { MedicationData, Operation, PatientData } from './types';

/** Linha local → formato do servidor. Contrato em docs/SERVIDOR.md. */

/** O servidor recusa texto em branco. Caractere nulo e metade de emoji derrubariam o lote inteiro de envio. */
export function text(value: string | null | undefined): string | null {
  const clean = value?.replace(/[\0\uD800-\uDFFF]/gu, '');
  return clean?.trim() ? clean : null;
}

/** Fuso vazio (paciente que segue o aparelho) não passa em `assertAccepted`. */
export function patientData(row: ProfileRow): PatientData {
  return {
    name: text(row.name) ?? '',
    relationship: text(row.relationship),
    birth_date: text(row.birthDate),
    color: text(row.color),
    time_zone: row.timeZone ?? '',
  };
}

export function medicationData(row: MedicationRow): MedicationData {
  const fixed = row.scheduleKind === 'FIXED_TIMES';
  return {
    name: text(row.name) ?? '',
    active_ingredient: text(row.activeIngredient),
    catalog_id: text(row.catalogId),
    strength: text(row.strength),
    unit: row.unit,
    treatment_type: row.treatmentType,
    prescription_type: row.prescriptionType,
    starts_at: row.startsAt.toISOString(),
    duration_days: row.durationDays || null,
    schedule_kind: row.scheduleKind,
    schedule_times: fixed ? row.scheduleTimes : null,
    interval_hours: fixed ? null : row.intervalHours,
    dose_amount: row.doseAmount,
    units_per_package: row.unitsPerPackage,
    low_stock_lead_days: row.lowStockLeadDays,
    renewal_lead_days: row.renewalLeadDays,
    instructions: text(row.instructions),
    archived: row.archived,
    ended_on: text(row.endedOn),
  };
}

/** Só os campos que mudaram, para não apagar o que outro aparelho mudou nos demais. Nulo = nada mudou. */
export function changedFields<T extends object>(before: T, after: T): Partial<T> | null {
  const keys = (Object.keys(after) as (keyof T)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  return keys.length ? (Object.fromEntries(keys.map((k) => [k, after[k]])) as Partial<T>) : null;
}

export function prescriptionPhotoPath(patientUid: string, prescriptionUid: string): string {
  return `${patientUid}/${prescriptionUid}.jpg`;
}

export function prescriptionOperation(row: PrescriptionRow, medicationUid: string): Operation {
  return {
    fn: 'add_prescription',
    args: {
      p_id: row.uid,
      p_medication: medicationUid,
      p_issued_on: row.issuedOn,
      p_validity_days: row.validityDays,
      p_prescriber: text(row.prescriber),
      p_photo_path: row.photoPath,
    },
  };
}

export function movementOperation(
  row: Pick<StockMovementRow, 'uid' | 'amount' | 'clock'> & { kind: 'COUNT' | 'PURCHASE' },
  medicationUid: string,
): Operation {
  return { fn: 'add_stock_movement', args: { p_id: row.uid, p_medication: medicationUid, p_kind: row.kind, p_amount: row.amount, p_clock: row.clock } };
}

/** Sem `offline`, o sincronizador decide na hora de enviar. */
export function doseOperation(row: DoseLogRow, medicationUid: string, offline?: true): Operation {
  const taken = row.status === 'TAKEN';
  const deducts = taken && row.stockUid != null && row.stockClock != null;
  return {
    fn: 'record_dose',
    args: {
      p_id: row.uid,
      p_medication: medicationUid,
      p_scheduled_at: row.scheduledAt.toISOString(),
      p_status: row.status,
      p_amount: row.amount,
      p_taken_at: taken ? (row.takenAt ?? row.recordedAt).toISOString() : null,
      p_note: text(row.note),
      p_recorded_at: row.recordedAt.toISOString(),
      p_movement_id: deducts ? row.stockUid : null,
      p_clock: deducts ? row.stockClock : null,
      ...(offline ? { p_offline: offline } : {}),
    },
  };
}

// Limites do servidor (checks em supabase/migrations/*tabelas.sql) ------------------------

function maxText(label: string, value: string | null | undefined, max: number) {
  // O servidor conta caracteres; `length` contaria um emoji como dois.
  if (value && [...value].length > max) throw new Error(`${label}: use no máximo ${max} caracteres`);
}

function wholeNumber(label: string, value: number | null | undefined, min: number, max: number) {
  if (value != null && !(Number.isInteger(value) && value >= min && value <= max)) {
    throw new Error(`${label}: use um número inteiro entre ${min} e ${max}`);
  }
}

function atMost(label: string, value: number | null | undefined, max: number) {
  if (value != null && !(value <= max)) throw new Error(`${label}: o máximo é ${max}`);
}

function validDay(label: string, value: string | null | undefined) {
  if (value && !(value > '1890-01-01' && value < '2200-01-01')) throw new Error(`${label}: data fora do período aceito`);
}

const MAX_AMOUNT = 100_000;

function assertPatient(data: Partial<PatientData>) {
  if (data.name === '') throw new Error('Informe o nome');
  maxText('Nome', data.name, 120);
  maxText('Parentesco', data.relationship, 60);
  maxText('Cor', data.color, 30);
  validDay('Nascimento', data.birth_date);
  const zone = data.time_zone;
  // O servidor só aceita nomes com região: siglas e "+03:00" não seguem o calendário local.
  if (zone !== undefined && !(zone === 'UTC' || (zone.includes('/') && zone.length <= 64))) {
    throw new Error('O fuso horário de quem é compartilhado precisa ser fixo, com região e cidade');
  }
}

function assertMedication(data: Partial<MedicationData>) {
  if (data.name === '') throw new Error('Informe o nome do medicamento');
  maxText('Nome', data.name, 200);
  maxText('Princípio ativo', data.active_ingredient, 500);
  maxText('Código do catálogo', data.catalog_id, 100);
  maxText('Concentração', data.strength, 200);
  maxText('Instruções', data.instructions, 2000);
  wholeNumber('Duração em dias', data.duration_days, 1, 36_500);
  wholeNumber('Antecedência do aviso de estoque', data.low_stock_lead_days, 0, 365);
  wholeNumber('Antecedência do aviso de receita', data.renewal_lead_days, 0, 365);
  atMost('Dose', data.dose_amount, MAX_AMOUNT);
  atMost('Embalagem', data.units_per_package, MAX_AMOUNT);
  atMost('Intervalo em horas', data.interval_hours, 8784);
  atMost('Horários por dia', data.schedule_times?.length, 48);
  if (data.starts_at && !(data.starts_at > '2000-01-01T00:00:00.000Z' && data.starts_at < '2200')) {
    throw new Error('Início do tratamento: data fora do período aceito');
  }
  validDay('Fim do tratamento', data.ended_on);
}

/** Recusa na hora, em português, o que o servidor recusaria depois: uma criação recusada acaba apagada do aparelho. */
export function assertAccepted({ fn, args }: Operation): void {
  switch (fn) {
    case 'create_patient':
      if (!args.p_display_name.trim()) throw new Error('Informe o seu nome');
      maxText('Seu nome', args.p_display_name, 60);
      return assertPatient(args.p_data);
    case 'update_patient':
      return assertPatient(args.p_data);
    case 'save_medication':
      return assertMedication(args.p_data);
    case 'add_prescription':
      maxText('Nome do médico', args.p_prescriber, 200);
      wholeNumber('Validade em dias', args.p_validity_days, 1, 3660);
      return validDay('Emissão da receita', args.p_issued_on);
    case 'add_stock_movement':
      return atMost('Quantidade', args.p_amount, MAX_AMOUNT);
    case 'record_dose':
      return maxText('Motivo', args.p_note, 500);
  }
}
