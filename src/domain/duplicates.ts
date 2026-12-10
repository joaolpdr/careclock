/** Remove acentos, caixa e espaços extras para comparar nomes de princípio ativo. */
export function normalizeIngredient(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface IngredientCandidate {
  id?: number;
  name: string;
  activeIngredient: string | null;
}

/**
 * US-12: remédios ativos da mesma pessoa que têm o mesmo princípio ativo do novo cadastro.
 * Sem princípio ativo informado (cadastro manual) não há como comparar, então não avisa.
 * `ignoreId` evita que um remédio seja comparado com ele mesmo durante a edição.
 */
export function findSameActiveIngredient<T extends IngredientCandidate>(
  existing: T[],
  activeIngredient: string | null | undefined,
  ignoreId?: number,
): T[] {
  if (!activeIngredient?.trim()) return [];
  const target = normalizeIngredient(activeIngredient);
  return existing.filter(
    (med) =>
      med.id !== ignoreId &&
      med.activeIngredient != null &&
      normalizeIngredient(med.activeIngredient) === target,
  );
}
