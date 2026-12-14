import { and, desc, eq, gte, sql } from 'drizzle-orm';

import { foldStock, nextClock, type StockMovementKind } from '@/domain/stock-ledger';

import { medications, stockMovements } from './schema';
import type { AppDatabase } from './types';

export interface MovementRef {
  uid: string;
  clock: number;
}

/**
 * Acrescenta um movimento e atualiza o estoque guardado no remédio.
 * Sem `clock`, o movimento é o mais recente de todos; sem `uid`, ganha um novo.
 * Chame dentro de uma transação, com os outros dados que mudam junto.
 */
export function addStockMovement(
  tx: AppDatabase,
  medicationId: number,
  kind: StockMovementKind,
  amount: number,
  at: Partial<MovementRef> = {},
): MovementRef {
  const added = tx
    .insert(stockMovements)
    .values({ medicationId, kind, amount, uid: at.uid, clock: at.clock ?? newestClock(tx, medicationId) })
    .returning({ uid: stockMovements.uid, clock: stockMovements.clock })
    .get();
  refreshStock(tx, medicationId);
  return added;
}

function newestClock(tx: AppDatabase, medicationId: number): number {
  const last = tx
    .select({ clock: sql<number | null>`max(${stockMovements.clock})` })
    .from(stockMovements)
    .where(eq(stockMovements.medicationId, medicationId))
    .get();
  // Pula um número: o estorno de uma dose entra em `clock - 1` e não pode empatar com a contagem anterior.
  return nextClock(last?.clock == null ? null : last.clock + 1, Date.now());
}

/** Recalcula o estoque a partir dos movimentos. A última contagem dispensa tudo o que veio antes dela. */
export function refreshStock(tx: AppDatabase, medicationId: number): void {
  const ofMedication = eq(stockMovements.medicationId, medicationId);
  const count = tx
    .select({ clock: stockMovements.clock })
    .from(stockMovements)
    .where(and(ofMedication, eq(stockMovements.kind, 'COUNT')))
    .orderBy(desc(stockMovements.clock))
    .limit(1)
    .get();
  const movements = tx
    .select()
    .from(stockMovements)
    .where(count ? and(ofMedication, gte(stockMovements.clock, count.clock)) : ofMedication)
    .all();
  const { quantity, known } = foldStock(movements);
  tx.update(medications).set({ stockQuantity: quantity, stockKnown: known }).where(eq(medications.id, medicationId)).run();
}
