import { SAMPLE_CATALOG } from '../sample-data';
import { findByBarcode, findById, searchCatalog } from '../search';

describe('searchCatalog', () => {
  it('acha pela marca e agrupa as apresentações e os genéricos (como na T9)', () => {
    const groups = searchCatalog(SAMPLE_CATALOG, 'rivotril');
    expect(groups.map((g) => g.title)).toEqual(['Rivotril · clonazepam', 'Genéricos com clonazepam']);
    expect(groups[0].entries.map((e) => e.strength)).toEqual(['0,5 mg', '2 mg', '2,5 mg/ml']);
    expect(groups[1].entries.every((e) => e.generic)).toBe(true);
  });

  it('acha pelo princípio ativo, sem acento e sem caixa', () => {
    const titles = searchCatalog(SAMPLE_CATALOG, 'LOSARTANA POTASSICA').map((g) => g.title);
    expect(titles).toEqual(['Genéricos com losartana potássica']);
    expect(searchCatalog(SAMPLE_CATALOG, 'levotiroxina').map((g) => g.title)).toEqual([
      'Puran T4 · levotiroxina sódica',
      'Genéricos com levotiroxina sódica',
    ]);
  });

  it('aceita várias palavras em qualquer ordem', () => {
    expect(searchCatalog(SAMPLE_CATALOG, 'xr glifage')[0].entries.some((e) => e.brand === 'Glifage XR')).toBe(true);
  });

  it('não busca com menos de 2 letras e devolve vazio quando não acha', () => {
    expect(searchCatalog(SAMPLE_CATALOG, 'r')).toEqual([]);
    expect(searchCatalog(SAMPLE_CATALOG, 'xyzabc')).toEqual([]);
  });
});

describe('findByBarcode', () => {
  it('acha a apresentação exata e tolera zeros à esquerda', () => {
    expect(findByBarcode(SAMPLE_CATALOG, '0000000000017')?.id).toBe('rivotril-0.5-cp-30');
    expect(findByBarcode(SAMPLE_CATALOG, '17')?.id).toBe('rivotril-0.5-cp-30');
  });

  it('devolve undefined para código desconhecido ou vazio', () => {
    expect(findByBarcode(SAMPLE_CATALOG, '7891234567890')).toBeUndefined();
    expect(findByBarcode(SAMPLE_CATALOG, '')).toBeUndefined();
  });
});

describe('findById', () => {
  it('acha pelo id', () => {
    expect(findById(SAMPLE_CATALOG, 'glifage-850-cp-30')?.brand).toBe('Glifage');
  });
});
