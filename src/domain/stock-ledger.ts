/**
 * Estoque como soma de movimentos. Um número único se perderia quando dois cuidadores
 * mexem ao mesmo tempo; a lista de movimentos dá o mesmo resultado em todos os celulares.
 * - COUNT: a pessoa contou o que tem (valor absoluto).
 * - PURCHASE: compra (soma).
 * - DOSE: dose tomada (negativo) ou desfeita (positivo).
 */
export type StockMovementKind = 'COUNT' | 'PURCHASE' | 'DOSE';

export interface StockMovement {
  kind: StockMovementKind;
  amount: number;
  /** Ordem dos movimentos: cresce sempre, mesmo que o relógio do aparelho volte. */
  clock: number;
  uid: string;
}

export interface StockLevel {
  quantity: number;
  /** Falso até a primeira contagem ou compra (US-11). */
  known: boolean;
}

export function foldStock(movements: StockMovement[]): StockLevel {
  const ordered = [...movements].sort((a, b) => a.clock - b.clock || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
  let quantity = 0;
  let known = false;
  for (const { kind, amount } of ordered) {
    if (kind === 'COUNT') {
      quantity = amount;
      known = true;
    } else if (kind === 'PURCHASE') {
      quantity += amount;
      known = true;
    } else if (known) {
      // RN-04: o estoque nunca fica negativo, mesmo que a contagem da pessoa estivesse errada.
      quantity = Math.max(0, quantity + amount);
    }
  }
  return { quantity: Math.round(quantity * 1e6) / 1e6, known };
}

/** Próximo valor da ordem: depois de tudo o que já se conhece. */
export function nextClock(lastClock: number | null | undefined, now: number): number {
  return Math.max(now, (lastClock ?? 0) + 1);
}
