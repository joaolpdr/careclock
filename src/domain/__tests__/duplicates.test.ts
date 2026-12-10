import { findSameActiveIngredient, normalizeIngredient } from '../duplicates';

const meds = [
  { id: 1, name: 'Metformina 850 mg', activeIngredient: 'metformina' },
  { id: 2, name: 'Losartana 50 mg', activeIngredient: 'Losartana Potássica' },
  { id: 3, name: 'Vitamina D manipulada', activeIngredient: null },
];

describe('normalizeIngredient', () => {
  it('ignora acentos, caixa e espaços extras', () => {
    expect(normalizeIngredient('  Losartana   POTÁSSICA ')).toBe('losartana potassica');
  });
});

describe('findSameActiveIngredient', () => {
  it('encontra o mesmo princípio ativo com grafia diferente', () => {
    expect(findSameActiveIngredient(meds, 'losartana potassica')).toEqual([meds[1]]);
    expect(findSameActiveIngredient(meds, 'METFORMINA')).toEqual([meds[0]]);
  });

  it('não avisa quando o princípio ativo é diferente ou desconhecido', () => {
    expect(findSameActiveIngredient(meds, 'clonazepam')).toEqual([]);
    expect(findSameActiveIngredient(meds, null)).toEqual([]);
    expect(findSameActiveIngredient(meds, '   ')).toEqual([]);
  });

  it('ignora o próprio remédio durante a edição', () => {
    expect(findSameActiveIngredient(meds, 'metformina', 1)).toEqual([]);
  });
});
