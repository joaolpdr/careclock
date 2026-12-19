import { sql } from 'drizzle-orm';

import { createTestDatabase } from '@/db/__tests__/test-db';

import { createCatalogStore } from '../store';
import { fixture, noPause, storeWithFixture, syntheticEntries } from './helpers';

describe('busca', () => {
  it('acha pela marca e agrupa as apresentações e os genéricos (como na T9)', async () => {
    const { store } = await storeWithFixture();
    const groups = store.search('rivotril');
    expect(groups.map((g) => g.title)).toEqual(['Rivotril · clonazepam', 'Genéricos com clonazepam']);
    // Concentração em ordem de número: 0,5 mg antes de 2 mg.
    expect(groups[0].entries.map((e) => e.strength)).toEqual(['0,5 mg', '2 mg', '2,5 mg/ml']);
    expect(groups[1].entries.every((e) => e.generic)).toBe(true);
  });

  it('ignora acento e caixa', async () => {
    const { store } = await storeWithFixture();
    expect(store.search('LOSARTANA POTASSICA').map((g) => g.title)).toEqual(['Genéricos com losartana potássica']);
    expect(store.search('Puran').map((g) => g.title)).toEqual(['Puran T4 · levotiroxina sódica', 'Genéricos com levotiroxina sódica']);
    expect(store.search('cápsula')).toEqual([]); // a forma não entra na busca
  });

  it('acha pelo princípio ativo, com as marcas antes dos genéricos', async () => {
    const { store } = await storeWithFixture();
    expect(store.search('levotiroxina').map((g) => g.title)).toEqual([
      'Puran T4 · levotiroxina sódica',
      'Genéricos com levotiroxina sódica',
    ]);
    expect(store.search('metformina').map((g) => g.title)).toEqual([
      'Glifage · cloridrato de metformina',
      'Glifage XR · cloridrato de metformina',
      'Genéricos com cloridrato de metformina',
    ]);
  });

  it('acha combinações por qualquer um dos princípios ativos', async () => {
    const { store } = await storeWithFixture();
    const titles = store.search('cafeina').map((g) => g.title);
    expect(titles).toEqual(['Benegrip · dipirona monoidratada + clorfeniramina + cafeína']);
    // "dipirona" acha o genérico e a combinação; o nome que começa com o termo vem primeiro.
    expect(store.search('dipirona').map((g) => g.title)).toEqual([
      'Genéricos com dipirona monoidratada',
      'Benegrip · dipirona monoidratada + clorfeniramina + cafeína',
    ]);
  });

  it('aceita várias palavras em qualquer ordem, inclusive a concentração', async () => {
    const { store } = await storeWithFixture();
    expect(store.search('xr glifage')[0].entries.map((e) => e.brand)).toEqual(['Glifage XR']);
    expect(store.search('rivotril 0,5')[0].entries.map((e) => e.id)).toEqual(['cmed:500100002']);
  });

  it('não busca com menos de 2 letras, devolve vazio quando não acha e não quebra com curingas do SQL', async () => {
    const { store } = await storeWithFixture();
    expect(store.search('r')).toEqual([]);
    expect(store.search('xyzabc')).toEqual([]);
    expect(store.search('%%')).toEqual([]);
    expect(store.search("riv'_")).toEqual([]);
  });

  it('mostra o nome-só (sem apresentação) e a caixa sem tamanho como null', async () => {
    const { store } = await storeWithFixture();
    const [group] = store.search('maracugina');
    expect(group.title).toBe('Maracugina · passiflora incarnata');
    expect(group.entries[0]).toMatchObject({ kind: 'name_only', packageSize: null, strength: '' });
    expect(store.byId('cmed:500100003')?.packageSize).toBeNull();
  });

  it('limita o tamanho dos resultados', async () => {
    const db = await createTestDatabase();
    const store = createCatalogStore(db);
    await store.importCatalog({ version: '2026-12', generatedAt: '', source: 'ANVISA/CMED', entries: syntheticEntries(3000) }, { pause: noPause });
    const groups = store.search('losartana');
    const total = groups.reduce((n, g) => n + g.entries.length, 0);
    expect(total).toBeGreaterThan(10);
    expect(total).toBeLessThanOrEqual(150);
    expect(groups.every((g) => g.entries.length <= 25)).toBe(true);
  });
});

describe('código de barras', () => {
  it('acha a apresentação exata, com qualquer um dos códigos da caixa', async () => {
    const { store } = await storeWithFixture();
    expect(store.byBarcode('7896226500010')?.id).toBe('cmed:500100002');
    expect(store.byBarcode('7896004700029')?.id).toBe('cmed:500100004');
    expect(store.byBarcode(' 789 6004 70001 2 ')?.id).toBe('cmed:500100004');
  });

  it('UPC-A (12 dígitos) e EAN-13 (com 0 na frente) são o mesmo código', async () => {
    const { store } = await storeWithFixture();
    // Guardado como UPC-A, lido como EAN-13.
    expect(store.byBarcode('0030573014408')?.brand).toBe('Advil');
    expect(store.byBarcode('030573014408')?.brand).toBe('Advil');
  });

  it('devolve undefined para código desconhecido ou vazio', async () => {
    const { store } = await storeWithFixture();
    expect(store.byBarcode('7891234567890')).toBeUndefined();
    expect(store.byBarcode('')).toBeUndefined();
    expect(store.byBarcode('000')).toBeUndefined();
  });
});

describe('byId', () => {
  it('acha pelo id; o id antigo da amostra não acha nada (o remédio salvo segue com o que tem)', async () => {
    const { store } = await storeWithFixture();
    expect(store.byId('cmed:500300001')?.brand).toBe('Glifage');
    expect(store.byId('rivotril-0.5-cp-30')).toBeUndefined();
  });
});

describe('importação e versão', () => {
  it('banco vazio: nada aparece antes de importar', async () => {
    const store = createCatalogStore(await createTestDatabase());
    expect(store.currentVersion()).toBeNull();
    expect(store.info()).toBeNull();
    expect(store.search('rivotril')).toEqual([]);
    expect(store.byBarcode('7896226500010')).toBeUndefined();
  });

  it('importa a versão nova, guarda versão e fonte e não reimporta a mesma nem uma mais antiga', async () => {
    const { store } = await storeWithFixture();
    expect(store.info()).toEqual({ version: '2026-12', source: 'ANVISA/CMED' });
    expect(store.count()).toBe(16);
    expect(await store.importCatalog(fixture(), { pause: noPause })).toBe(false);
    expect(await store.importCatalog({ ...fixture(), version: '2026-11' }, { pause: noPause })).toBe(false);
  });

  it('troca de versão de uma vez e apaga a antiga', async () => {
    const { db, store } = await storeWithFixture();
    const next = fixture();
    next.version = '2027-01';
    next.entries = next.entries.filter((e) => e.brand !== 'Puran T4');
    expect(await store.importCatalog(next, { pause: noPause })).toBe(true);
    expect(store.currentVersion()).toBe('2027-01');
    expect(store.search('puran')).toEqual([]);
    expect(store.byBarcode('7891058001155')).toBeUndefined();
    // Nenhuma linha da versão antiga sobrou.
    const left = db.all<{ n: number }>(sql`select count(*) as n from catalog_entries where version <> '2027-01'`);
    expect(left[0].n).toBe(0);
  });

  it('enquanto importa, a busca usa a versão anterior; interrompida, a anterior continua e as sobras saem', async () => {
    const { store } = await storeWithFixture();
    const next = { ...fixture(), version: '2027-01', entries: syntheticEntries(1000) };
    let seenDuring: string[] = [];
    let batches = 0;
    const failing = async () => {
      batches += 1;
      seenDuring = store.search('rivotril').map((g) => g.title);
      if (batches === 2) throw new Error('app fechado');
    };
    await expect(store.importCatalog(next, { pause: failing, batchSize: 200 })).rejects.toThrow('app fechado');
    expect(seenDuring).toEqual(['Rivotril · clonazepam', 'Genéricos com clonazepam']);
    expect(store.currentVersion()).toBe('2026-12');
    expect(store.search('losartana').map((g) => g.title)).toEqual(['Genéricos com losartana potássica']);

    await store.cleanup(noPause);
    expect(await store.importCatalog(next, { pause: noPause, batchSize: 200 })).toBe(true);
    expect(store.count()).toBe(1000);
  });

  it('importa 25 mil entradas em lotes, sem lote longo', async () => {
    const store = createCatalogStore(await createTestDatabase());
    const entries = syntheticEntries(25000);
    const pauses: number[] = [];
    let last = performance.now();
    const started = last;
    const pause = async () => {
      const now = performance.now();
      pauses.push(now - last);
      last = now;
    };
    await store.importCatalog({ version: '2026-12', generatedAt: '', source: 'ANVISA/CMED', entries }, { pause });
    const total = performance.now() - started;
    const longest = Math.max(...pauses);

    const searchStart = performance.now();
    store.search('losartana 25');
    const searchMs = performance.now() - searchStart;
    const barcodeStart = performance.now();
    expect(store.byBarcode('7890000012345')?.id).toBe('cmed:900012345');
    const barcodeMs = performance.now() - barcodeStart;

    console.info(
      `[catálogo] 25.000 entradas: ${Math.round(total)} ms no total, ${pauses.length} lotes, lote mais longo ${Math.round(longest)} ms; ` +
        `busca ${searchMs.toFixed(1)} ms; código de barras ${barcodeMs.toFixed(1)} ms (sql.js)`,
    );
    expect(store.count()).toBe(25000);
    expect(total).toBeLessThan(30000);
  });
});
