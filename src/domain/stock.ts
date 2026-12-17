import { addDaysToLocalDate, daysBetween } from './dates';
import { generateDoseTimes, iterateDoseTimes } from './schedule';
import type { LocalDate, MedicationPlan } from './types';
import { localDateIn } from './zone';

/** Tolerância para somas de frações (ex.: 0.1 + 0.2). */
export const EPSILON = 1e-9;

export const DEFAULT_LOW_STOCK_LEAD_DAYS = 7;

export type StockStatus = 'OK' | 'LOW' | 'EMPTY' | 'SUFFICIENT_UNTIL_END';

export interface StockForecast {
  /** Última dose que o estoque atual cobre (null se não cobre nenhuma). */
  lastCoveredDoseAt: Date | null;
  /** Primeira dose sem estoque (null se o estoque cobre até o fim do tratamento). */
  runsOutAt: Date | null;
  /** Dias de calendário de hoje até `runsOutAt` (null se não acaba). */
  daysRemaining: number | null;
  lowStockAlertOn: LocalDate | null;
  status: StockStatus;
}

/** Quantidade consumida na janela `[from, to)`. */
export function consumptionBetween(plan: MedicationPlan, from: Date, to: Date): number {
  return generateDoseTimes(plan, from, to).length * plan.doseAmount;
}

export function stockForecast(
  plan: MedicationPlan,
  stock: number,
  now: Date,
  options: { lowStockLeadDays?: number } = {},
): StockForecast {
  if (!(stock >= 0)) throw new Error(`Estoque inválido: ${stock}`);
  if (!(plan.doseAmount > 0)) throw new Error(`Dose inválida: ${plan.doseAmount}`);
  const leadDays = options.lowStockLeadDays ?? DEFAULT_LOW_STOCK_LEAD_DAYS;

  const coveredDoses = Math.floor(stock / plan.doseAmount + EPSILON);
  let lastCoveredDoseAt: Date | null = null;
  let runsOutAt: Date | null = null;
  let count = 0;
  for (const dose of iterateDoseTimes(plan, now)) {
    if (count === coveredDoses) {
      runsOutAt = dose;
      break;
    }
    lastCoveredDoseAt = dose;
    count++;
  }

  if (runsOutAt === null) {
    return {
      lastCoveredDoseAt,
      runsOutAt: null,
      daysRemaining: null,
      lowStockAlertOn: null,
      status: 'SUFFICIENT_UNTIL_END',
    };
  }

  const today = localDateIn(now, plan.timeZone);
  const lowStockAlertOn = addDaysToLocalDate(localDateIn(runsOutAt, plan.timeZone), -leadDays);
  const status: StockStatus =
    coveredDoses === 0 ? 'EMPTY' : today >= lowStockAlertOn ? 'LOW' : 'OK';

  return {
    lastCoveredDoseAt,
    runsOutAt,
    daysRemaining: daysBetween(today, localDateIn(runsOutAt, plan.timeZone)),
    lowStockAlertOn,
    status,
  };
}

/**
 * Campo "Tenho agora" da edição: o texto vira contagem só se a pessoa mexeu nele (`typed` não nulo) e mudou o valor
 * que o campo mostrava quando ela começou. Assim salvar outra mudança não regrava o estoque de quando a tela abriu.
 */
export function stockCountToSave(typed: string | null, shownWhenTouched: string): string | null {
  if (typed == null || typed.trim() === shownWhenTouched.trim()) return null;
  return typed;
}
