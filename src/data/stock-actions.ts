import { toMedicationPlan } from '@/db/mappers';
import type { MedicationRow } from '@/db/schema';
import { toLocalDate } from '@/domain/dates';
import { stockForecast } from '@/domain/stock';
import type { DosageUnit } from '@/domain/types';
import { formatAmount, formatDateBR, unitLabel } from '@/lib/format';

export interface PurchasePreview {
  /** Estoque depois da compra. */
  total: number;
  /** "8 + 60 = 68 comprimidos". */
  sum: string;
  /** "Dura até 10/01/2027" ou "Suficiente até o fim do tratamento". */
  lasts: string;
}

/** Prévia do estoque depois da compra (US-26). Estoque nunca informado conta como zero. */
export function previewPurchase(med: MedicationRow, quantity: number, now: Date): PurchasePreview {
  const before = med.stockKnown ? med.stockQuantity : 0;
  const total = before + quantity;
  const { runsOutAt } = stockForecast(toMedicationPlan(med), total, now, { lowStockLeadDays: med.lowStockLeadDays });
  return {
    total,
    sum: `${formatAmount(before)} + ${formatAmount(quantity)} = ${formatAmount(total)} ${unitLabel(med.unit, total)}`,
    lasts: runsOutAt ? `Dura até ${formatDateBR(toLocalDate(runsOutAt))}` : 'Suficiente até o fim do tratamento',
  };
}

export interface PackageWords {
  singular: string;
  plural: string;
  question: string;
}

/** Líquido vem em frasco; o resto, em caixa. */
export function packageWords(unit: DosageUnit): PackageWords {
  return unit === 'ml' || unit === 'gota'
    ? { singular: 'frasco', plural: 'frascos', question: 'Quantos frascos você comprou?' }
    : { singular: 'caixa', plural: 'caixas', question: 'Quantas caixas você comprou?' };
}
