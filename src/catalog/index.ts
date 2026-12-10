import { SAMPLE_CATALOG } from './sample-data';
import { findByBarcode, findById, searchCatalog } from './search';

export type { CatalogEntry, CatalogSearchGroup } from './types';

/**
 * Ponto único de acesso ao catálogo. Trocar a amostra pelo catálogo oficial (RNF-15: atualizável
 * sem nova versão) muda só esta camada.
 */
export const catalog = {
  search: (query: string) => searchCatalog(SAMPLE_CATALOG, query),
  byBarcode: (code: string) => findByBarcode(SAMPLE_CATALOG, code),
  byId: (id: string) => findById(SAMPLE_CATALOG, id),
  isSample: true,
};
