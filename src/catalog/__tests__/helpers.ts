import fs from 'node:fs';
import path from 'node:path';

import { createTestDatabase } from '@/db/__tests__/test-db';

import { parseCatalogFile } from '../file';
import { createCatalogStore } from '../store';
import type { CatalogEntry, CatalogFile } from '../types';

export const fixtureText = () => fs.readFileSync(path.join(__dirname, 'fixtures/catalogo.json'), 'utf8');
export const fixture = (): CatalogFile => parseCatalogFile(fixtureText());
export const noPause = () => Promise.resolve();

/** Banco de teste com o catálogo da fixture já importado. */
export async function storeWithFixture() {
  const db = await createTestDatabase();
  const store = createCatalogStore(db);
  await store.importCatalog(fixture(), { pause: noPause });
  return { db, store };
}

const INGREDIENTS = ['losartana potássica', 'cloridrato de metformina', 'atenolol', 'sinvastatina', 'omeprazol', 'enalapril'];

/** `n` apresentações sintéticas, parecidas com as da CMED (marcas, genéricos, 1 a 2 códigos de barras). */
export function syntheticEntries(n: number): CatalogEntry[] {
  return Array.from({ length: n }, (_, i) => {
    const ingredient = INGREDIENTS[i % INGREDIENTS.length];
    const generic = i % 3 === 0;
    return {
      id: `cmed:${900000000 + i}`,
      brand: generic ? ingredient : `Marca${Math.floor(i / 7)}`,
      activeIngredient: ingredient,
      strength: `${(i % 9) * 10 + 5} mg`,
      form: 'Comprimido revestido',
      unit: 'comprimido',
      packageSize: i % 11 === 0 ? null : 30,
      packageLabel: 'caixa com 30',
      manufacturer: `Laboratório ${i % 40}`,
      generic,
      prescriptionType: 'SIMPLES',
      stripe: 'Tarja vermelha',
      barcodes: i % 2 ? [`789${String(i).padStart(10, '0')}`] : [`789${String(i).padStart(10, '0')}`, `780${String(i).padStart(10, '0')}`],
    };
  });
}
