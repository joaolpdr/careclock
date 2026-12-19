import { versionLabel } from './normalize';
import { catalogStore } from './runner';

export type { CatalogEntry, CatalogSearchGroup } from './types';
export { CatalogRunner, startCatalog, useCatalogVersion } from './runner';

/**
 * Ponto único de acesso ao catálogo (ANVISA/CMED, docs/CATALOGO.md), guardado no SQLite do aparelho.
 * Funciona sem internet. Antes da primeira importação terminar, a busca devolve vazio.
 */
export const catalog = {
  search: (query: string) => catalogStore.search(query),
  byBarcode: (code: string) => catalogStore.byBarcode(code),
  /** Sem entrada (ex.: `catalog_id` da antiga amostra), devolve undefined: o remédio segue com o que já tem salvo. */
  byId: (id: string) => catalogStore.byId(id),
  isSample: false,
  /** "Lista de medicamentos: ANVISA/CMED, dez/2026", ou null antes da primeira importação. */
  label(): string | null {
    const info = catalogStore.info();
    return info ? `Lista de medicamentos: ${info.source}, ${versionLabel(info.version)}` : null;
  },
};
