import { addDaysToLocalDate, daysBetween } from './dates';
import type { LocalDate, Prescription, PrescriptionType } from './types';

export const DEFAULT_RENEWAL_LEAD_DAYS = 7;

/**
 * Sugestões de validade (em dias) exibidas no cadastro — o usuário sempre pode editar.
 *
 * TODO(validação): confirmar com farmacêutico/legislação vigente antes do lançamento.
 * - CONTROLE_ESPECIAL: 30 dias (Portaria SVS/MS 344/98).
 * - ANTIMICROBIANO: 10 dias (RDC 471/2021).
 * - SIMPLES: sem prazo nacional único; 180 dias é uma sugestão comum para uso contínuo.
 */
export const DEFAULT_VALIDITY_DAYS: Record<PrescriptionType, number | null> = {
  ISENTO: null,
  SIMPLES: 180,
  CONTROLE_ESPECIAL: 30,
  ANTIMICROBIANO: 10,
};

export function requiresPrescription(type: PrescriptionType): boolean {
  return type !== 'ISENTO';
}

export type RenewalStatus = 'VALID' | 'RENEW_SOON' | 'EXPIRED';

export interface RenewalInfo {
  /** Primeiro dia em que a receita NÃO é mais válida. */
  expiresOn: LocalDate;
  alertOn: LocalDate;
  daysUntilExpiry: number;
  status: RenewalStatus;
}

/** Alerta de renovação baseado na validade da receita. */
export function prescriptionRenewal(
  prescription: Prescription,
  today: LocalDate,
  leadDays: number = DEFAULT_RENEWAL_LEAD_DAYS,
): RenewalInfo {
  if (!(prescription.validityDays > 0)) {
    throw new Error(`Validade inválida: ${prescription.validityDays}`);
  }
  if (!(leadDays >= 0)) throw new Error(`Antecedência inválida: ${leadDays}`);

  const expiresOn = addDaysToLocalDate(prescription.issuedOn, prescription.validityDays);
  const candidate = addDaysToLocalDate(expiresOn, -leadDays);
  const alertOn = candidate < prescription.issuedOn ? prescription.issuedOn : candidate;

  const status: RenewalStatus =
    today >= expiresOn ? 'EXPIRED' : today >= alertOn ? 'RENEW_SOON' : 'VALID';

  return { expiresOn, alertOn, daysUntilExpiry: daysBetween(today, expiresOn), status };
}
