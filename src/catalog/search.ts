import { normalizeIngredient } from '@/domain/duplicates';

import type { CatalogEntry, CatalogSearchGroup } from './types';

const MIN_QUERY_LENGTH = 2;

function matches(entry: CatalogEntry, query: string): boolean {
  const haystack = normalizeIngredient(`${entry.brand} ${entry.activeIngredient}`);
  return query.split(' ').every((word) => haystack.includes(word));
}

/**
 * Busca por nome comercial ou princípio ativo (US-05), sem acento e sem caixa.
 * Agrupa as marcas encontradas e depois os genéricos de cada princípio ativo, como no mockup (T9).
 */
export function searchCatalog(catalog: CatalogEntry[], rawQuery: string): CatalogSearchGroup[] {
  const query = normalizeIngredient(rawQuery);
  if (query.length < MIN_QUERY_LENGTH) return [];

  const hits = catalog.filter((entry) => matches(entry, query));
  const ingredients = [...new Set(hits.map((e) => e.activeIngredient))];
  const groups: CatalogSearchGroup[] = [];

  for (const ingredient of ingredients) {
    const sameIngredient = catalog.filter((e) => e.activeIngredient === ingredient);
    const brands = [...new Set(sameIngredient.filter((e) => !e.generic).map((e) => e.brand))];
    for (const brand of brands) {
      const entries = sameIngredient.filter((e) => !e.generic && e.brand === brand);
      if (entries.some((e) => hits.includes(e)) || hits.some((h) => h.generic)) {
        groups.push({ title: `${brand} · ${ingredient}`, entries });
      }
    }
    const generics = sameIngredient.filter((e) => e.generic);
    if (generics.length) groups.push({ title: `Genéricos com ${ingredient}`, entries: generics });
  }
  return groups;
}

/** Leitura do código de barras (US-06). Ignora espaços e zeros de preenchimento à esquerda (UPC-A × EAN-13). */
export function findByBarcode(catalog: CatalogEntry[], code: string): CatalogEntry | undefined {
  const clean = (value: string) => value.replace(/\D/g, '').replace(/^0+/, '');
  const target = clean(code);
  if (!target) return undefined;
  return catalog.find((entry) => entry.barcodes.some((b) => clean(b) === target));
}

export function findById(catalog: CatalogEntry[], id: string): CatalogEntry | undefined {
  return catalog.find((entry) => entry.id === id);
}
