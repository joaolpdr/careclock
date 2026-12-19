import { normalizeIngredient } from '@/domain/duplicates';

/** Sem acento, minúsculas e espaços simples: "Losartana POTÁSSICA" → "losartana potassica". */
export const normalizeText = normalizeIngredient;

/** Palavras da busca, sem os curingas do LIKE (% _ \). */
export function queryWords(query: string): string[] {
  return normalizeText(query.replace(/[%_\\]/g, ' '))
    .split(' ')
    .filter(Boolean);
}

/** Só dígitos e sem zeros à esquerda: o UPC-A "012345678905" e o EAN-13 "0012345678905" viram o mesmo código. */
export function cleanBarcode(code: string): string {
  return code.replace(/\D/g, '').replace(/^0+/, '');
}

/** Primeiro número da concentração ("0,5 mg" → 0.5; "1.000 UI" → 1000), para ordenar. */
export function strengthOrder(strength: string): number | null {
  const match = strength.match(/\d[\d.]*(?:,\d+)?/);
  if (!match) return null;
  const value = Number(match[0].replace(/\.(?=\d{3}(?!\d))/g, '').replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

/**
 * Compara versões do catálogo ("2026-12", "2026-12.2", "2027-01"): números como números.
 * Negativo se `a` é mais antiga, zero se iguais, positivo se mais nova. Nula conta como a mais antiga.
 */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b) return (a ? 1 : 0) - (b ? 1 : 0);
  const parts = (v: string) => v.match(/\d+|\D+/g) ?? [];
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d/.test(x);
    const ny = /^\d/.test(y);
    const diff = nx && ny ? Number(x) - Number(y) : x < y ? -1 : x > y ? 1 : 0;
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** "2026-12" → "dez/2026" (o mês da lista CMED). Outros formatos ficam como estão. */
export function versionLabel(version: string): string {
  const match = version.match(/^(\d{4})-(\d{2})/);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && month ? `${month}/${match[1]}` : version;
}
