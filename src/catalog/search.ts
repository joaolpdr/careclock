import type { CatalogEntry, CatalogSearchGroup } from './types';

/** Princípios ativos diferentes mostrados numa busca. */
const MAX_INGREDIENTS = 6;
/** Apresentações por grupo: o resto aparece refinando a busca (ex.: "losartana 50"). */
const MAX_PER_GROUP = 25;

/**
 * Agrupa os resultados da busca como no mockup (T9): para cada princípio ativo, as marcas encontradas e depois
 * "Genéricos com <princípio ativo>". Os genéricos aparecem mesmo quando a busca foi pela marca (`genericsOf`).
 * `hits` já vem na ordem da busca; a ordem dos grupos segue a primeira aparição.
 */
export function groupResults(hits: CatalogEntry[], genericsOf: (ingredient: string) => CatalogEntry[]): CatalogSearchGroup[] {
  const ingredients = [...new Set(hits.map((e) => e.activeIngredient))].slice(0, MAX_INGREDIENTS);
  const groups: CatalogSearchGroup[] = [];

  for (const ingredient of ingredients) {
    const same = hits.filter((e) => e.activeIngredient === ingredient);
    const brands = new Map<string, CatalogEntry[]>();
    for (const e of same) {
      if (e.generic) continue;
      const list = brands.get(e.brand) ?? [];
      list.push(e);
      brands.set(e.brand, list);
    }
    for (const [brand, entries] of brands) {
      groups.push({ title: ingredient ? `${brand} · ${ingredient}` : brand, entries: entries.slice(0, MAX_PER_GROUP) });
    }
    if (!ingredient) continue;
    const found = same.filter((e) => e.generic);
    const generics = found.length ? found : genericsOf(ingredient);
    if (generics.length) groups.push({ title: `Genéricos com ${ingredient}`, entries: generics.slice(0, MAX_PER_GROUP) });
  }
  return groups;
}
