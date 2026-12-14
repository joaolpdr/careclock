/**
 * Tipos de domínio do CareClock.
 *
 * Convenções:
 * - Datas "de calendário" usam strings ISO `YYYY-MM-DD` (LocalDate).
 * - Horários do dia usam `HH:mm` (LocalTime).
 * - Instantes usam `Date`, sempre interpretados no fuso local do aparelho.
 */

export type LocalDate = string; // YYYY-MM-DD
export type LocalTime = string; // HH:mm

/** Uso contínuo (diabetes, tireoide, pressão) ou tratamento temporário (antibiótico, anti-inflamatório). */
export type TreatmentType = 'CONTINUOUS' | 'TEMPORARY';

/**
 * Tipo de receita exigida para a compra.
 * - ISENTO: medicamento isento de prescrição (MIP).
 * - SIMPLES: receita comum (ex.: levotiroxina, metformina).
 * - CONTROLE_ESPECIAL: Portaria SVS/MS 344/98 (tarja preta/vermelha com retenção).
 * - ANTIMICROBIANO: RDC 471/2021 (receita retida).
 */
export type PrescriptionType = 'ISENTO' | 'SIMPLES' | 'CONTROLE_ESPECIAL' | 'ANTIMICROBIANO';

export type DosageUnit = 'comprimido' | 'capsula' | 'ml' | 'gota' | 'unidade' | 'aplicacao';

export type Schedule =
  | { kind: 'FIXED_TIMES'; times: LocalTime[] }
  | { kind: 'INTERVAL'; intervalHours: number };

export interface MedicationPlan {
  /** Instante da primeira dose do tratamento. */
  startsAt: Date;
  /** Obrigatório para TEMPORARY; ausente em CONTINUOUS. */
  durationDays?: number;
  treatmentType: TreatmentType;
  schedule: Schedule;
  /** Quantidade por tomada, na unidade do medicamento (ex.: 1 comprimido, 10 gotas, 0.5 comprimido). */
  doseAmount: number;
  /** Fuso do paciente (IANA). Ausente = o do aparelho. */
  timeZone?: string | null;
}

export interface Prescription {
  issuedOn: LocalDate;
  validityDays: number;
}
