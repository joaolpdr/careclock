import { classifyPrescription, isKnownTarja, isSystemicAntiInfective, registry9, validBarcodes } from '../rules';
import { formatActiveIngredient, formatManufacturer, sentenceCase, titleCase } from '../text';

describe('tipo de receita e tarja (valores reais da coluna TARJA)', () => {
  it('tarja preta → controle especial', () => {
    expect(classifyPrescription('Tarja Preta', 'N3A - ANTIEPILÉPTICOS')).toEqual({ prescriptionType: 'CONTROLE_ESPECIAL', stripe: 'Tarja preta' });
  });

  it('vermelha sob restrição + anti-infeccioso sistêmico → antimicrobiano (amoxicilina)', () => {
    expect(classifyPrescription('Tarja Vermelha sob restrição', 'J1C1 - PENICILINAS ORAIS DE AMPLO ESPECTRO')).toEqual({
      prescriptionType: 'ANTIMICROBIANO',
      stripe: 'Tarja vermelha',
    });
    expect(classifyPrescription('Tarja Vermelha sob restrição', 'J2A - AGENTES SISTÊMICOS PARA INFECÇÕES FÚNGICAS').prescriptionType).toBe('ANTIMICROBIANO');
    expect(classifyPrescription('Tarja Vermelha sob restrição', 'J5B - ANTIVIRAIS PARA HERPES').prescriptionType).toBe('ANTIMICROBIANO');
  });

  it('vermelha sob restrição fora dos anti-infecciosos → controle especial (antidepressivo)', () => {
    expect(classifyPrescription('Tarja Vermelha sob restrição', 'N6A4 - ANTIDEPRESSIVOS SSRI').prescriptionType).toBe('CONTROLE_ESPECIAL');
    // J7 = vacinas: não é antimicrobiano
    expect(classifyPrescription('Tarja Vermelha sob restrição', 'J7E1 - VACINA PARA GRIPE').prescriptionType).toBe('CONTROLE_ESPECIAL');
  });

  it('tarja vermelha → simples; sem tarja → isento', () => {
    expect(classifyPrescription('Tarja Vermelha', 'C9C - ANTAGONISTAS DA ANGIOTENSINA II')).toEqual({ prescriptionType: 'SIMPLES', stripe: 'Tarja vermelha' });
    expect(classifyPrescription('Tarja Sem Tarja', 'N2B - ANALGÉSICOS NÃO NARCÓTICOS')).toEqual({ prescriptionType: 'ISENTO', stripe: 'Sem tarja' });
  });

  it('tarja não informada ("- (*)") não vira isento', () => {
    expect(isKnownTarja('- (*)')).toBe(false);
    expect(classifyPrescription('- (*)', 'C7A0 - BETABLOQUEADORES PUROS')).toEqual({ prescriptionType: 'SIMPLES' });
    expect(classifyPrescription('- (*)', 'J1F - MACROLIDEOS E SIMILARES')).toEqual({ prescriptionType: 'ANTIMICROBIANO' });
    expect(classifyPrescription('- (*)', 'N5A1 - ANTIPSICÓTICOS ATÍPICOS', 'CONTROLE_ESPECIAL')).toEqual({ prescriptionType: 'CONTROLE_ESPECIAL' });
  });

  it('reconhece a classe nos dois estilos (EphMRA "J1" e ATC "J01")', () => {
    expect(isSystemicAntiInfective('J01CA04')).toBe(true);
    expect(isSystemicAntiInfective('J4A - ANTITUBERCULOSOS')).toBe(true);
    expect(isSystemicAntiInfective('J3A')).toBe(false);
    expect(isSystemicAntiInfective('J10')).toBe(false);
    expect(isSystemicAntiInfective('D6A - ANTIBIÓTICOS TÓPICOS')).toBe(false);
  });
});

describe('códigos de barras e registro', () => {
  it('fica só com EAN válidos, sem repetir', () => {
    expect(validBarcodes(['7891106000956', '-', null, '7891106000956', '12345', '78911060009561234', '00000000'])).toEqual(['7891106000956']);
    expect(validBarcodes(['78912345'])).toEqual(['78912345']);
  });

  it('cruza o registro da CMED (13 dígitos) com o da ANVISA (9 dígitos)', () => {
    expect(registry9('1705600230032')).toBe('170560023');
    expect(registry9('103700356')).toBe('103700356');
    expect(registry9('3700356')).toBe('003700356');
    expect(registry9('-')).toBeNull();
  });
});

describe('textos', () => {
  it('caixa de título com siglas', () => {
    expect(titleCase('RIVOTRIL')).toBe('Rivotril');
    expect(titleCase('GLIFAGE XR')).toBe('Glifage XR');
    expect(titleCase('PURAN T4')).toBe('Puran T4');
    expect(titleCase('BAYCUTEN N')).toBe('Baycuten N');
    expect(titleCase('CLORIDRATO DE METFORMINA')).toBe('Cloridrato de Metformina');
  });

  it('genérico em caixa de frase', () => {
    expect(sentenceCase('LEVOTIROXINA SÓDICA')).toBe('Levotiroxina sódica');
    expect(sentenceCase('LOSARTANA POTÁSSICA + HIDROCLOROTIAZIDA')).toBe('Losartana potássica + hidroclorotiazida');
  });

  it('princípio ativo: minúsculas e ";" vira " + "', () => {
    expect(formatActiveIngredient('21-ACETATO DE DEXAMETASONA;CLOTRIMAZOL')).toBe('21-acetato de dexametasona + clotrimazol');
    expect(formatActiveIngredient('CLONAZEPAM')).toBe('clonazepam');
  });

  it('laboratório', () => {
    expect(formatManufacturer('BAYER S.A.')).toBe('Bayer S.A.');
    expect(formatManufacturer('EMS S/A')).toBe('EMS S/A');
    expect(formatManufacturer('33009945000123 - PRODUTOS ROCHE QUÍMICOS E FARMACÊUTICOS S.A.')).toBe('Produtos Roche Químicos e Farmacêuticos S.A.');
  });
});
