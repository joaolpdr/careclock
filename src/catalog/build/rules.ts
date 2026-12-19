import type { PrescriptionType } from '../../domain/types';
import { stripAccents } from './text';

/**
 * Regras do contrato (docs/CATALOGO.md) que não dependem do texto da apresentação.
 */

export interface PrescriptionInfo {
  prescriptionType: PrescriptionType;
  /** Tarja exibida na confirmação; ausente quando a planilha não informa. */
  stripe?: string;
}

/**
 * Classe terapêutica de anti-infeccioso de uso sistêmico.
 * A CMED usa a classificação EphMRA ("J1C1 - PENICILINAS…"); o contrato fala em J01/J02/J04/J05
 * (estilo ATC). Aceitamos os dois jeitos: J1/J01, J2/J02, J4/J04, J5/J05.
 */
export function isSystemicAntiInfective(therapeuticClass: string): boolean {
  return /^\s*J0?[1245](?!\d)/i.test(therapeuticClass ?? '');
}

function normalizeTarja(tarja: unknown): string {
  return stripAccents(String(tarja ?? '')).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** A CMED informou a tarja? ("-" e "- (*)" = não informada.) */
export function isKnownTarja(tarja: unknown): boolean {
  const t = normalizeTarja(tarja);
  return t.includes('preta') || t.includes('vermelha') || t.includes('sem tarja');
}

/** Ordem de rigor, para escolher o lado seguro quando há dúvida. */
export const PRESCRIPTION_RANK: Record<PrescriptionType, number> = {
  ISENTO: 0,
  SIMPLES: 1,
  ANTIMICROBIANO: 2,
  CONTROLE_ESPECIAL: 3,
};

/**
 * TARJA + CLASSE TERAPÊUTICA → tipo de receita e tarja exibida.
 *
 * Tarja não informada ("- (*)", ~3.500 apresentações de venda em farmácia, quase todas com receita:
 * olanzapina, azitromicina, enoxaparina…) NÃO vira isento: usa `whenUnknown` (o tipo mais rigoroso
 * visto para a mesma substância em outras linhas) ou, sem isso, ANTIMICROBIANO para anti-infeccioso
 * sistêmico e SIMPLES para o resto. Sem `stripe`, porque a tarja de fato não é conhecida.
 */
export function classifyPrescription(
  tarja: string,
  therapeuticClass: string,
  whenUnknown?: PrescriptionType,
): PrescriptionInfo {
  const t = normalizeTarja(tarja);
  if (t.includes('preta')) return { prescriptionType: 'CONTROLE_ESPECIAL', stripe: 'Tarja preta' };
  if (t.includes('vermelha')) {
    if (t.includes('restricao')) {
      return {
        prescriptionType: isSystemicAntiInfective(therapeuticClass) ? 'ANTIMICROBIANO' : 'CONTROLE_ESPECIAL',
        stripe: 'Tarja vermelha',
      };
    }
    return { prescriptionType: 'SIMPLES', stripe: 'Tarja vermelha' };
  }
  if (t.includes('sem tarja')) return { prescriptionType: 'ISENTO', stripe: 'Sem tarja' };
  if (whenUnknown) return { prescriptionType: whenUnknown };
  return { prescriptionType: isSystemicAntiInfective(therapeuticClass) ? 'ANTIMICROBIANO' : 'SIMPLES' };
}

/** EAN 1/2/3 → só os códigos válidos (apenas dígitos, de 8 a 14), sem repetição. */
export function validBarcodes(values: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    if (v === null || v === undefined) continue;
    const code = String(v).trim();
    if (!/^\d{8,14}$/.test(code)) continue;
    if (/^0+$/.test(code)) continue;
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

/** Os 9 primeiros dígitos do registro (CMED tem 13; ANVISA tem 9 e às vezes perde zeros à esquerda). */
export function registry9(value: unknown): string | null {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length >= 13) return digits.slice(0, 9);
  if (digits.length <= 9) return digits.padStart(9, '0');
  // 10 a 12 dígitos: registro de 13 que perdeu zeros à esquerda.
  return digits.padStart(13, '0').slice(0, 9);
}

/** "Sim"/"Não" da planilha → booleano (aceita sem acento). */
export function isYes(value: unknown): boolean {
  return stripAccents(String(value ?? '')).trim().toLowerCase() === 'sim';
}

export function isNo(value: unknown): boolean {
  return stripAccents(String(value ?? '')).trim().toLowerCase() === 'nao';
}
