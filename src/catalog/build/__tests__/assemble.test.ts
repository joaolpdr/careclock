import { buildCatalog, versionFromFileName } from '../assemble';
import { parseCsv } from '../csv';
import { decodeCatalog, encodeCatalog } from '../encode';

const CMED_HEADER = [
  'SUBSTÂNCIA', 'CNPJ', 'LABORATÓRIO', 'CÓDIGO GGREM', 'REGISTRO', 'EAN 1', 'EAN 2', 'EAN 3', 'PRODUTO', 'APRESENTAÇÃO',
  'CLASSE TERAPÊUTICA', 'TIPO DE PRODUTO (STATUS DO PRODUTO)', 'REGIME DE PREÇO', 'PF Sem Impostos', 'RESTRIÇÃO HOSPITALAR', 'TARJA',
];

function cmedRow(o: {
  substance: string; lab?: string; ggrem: string; registry: string; ean?: string[]; product: string; presentation: string;
  klass: string; type?: string; hospital?: string; tarja: string;
}): (string | null)[] {
  const [e1 = '-', e2 = '-', e3 = '-'] = o.ean ?? [];
  return [o.substance, '00.000.000/0001-00', o.lab ?? 'LABORATÓRIO TESTE LTDA', o.ggrem, o.registry, e1, e2, e3, o.product, o.presentation,
    o.klass, o.type ?? 'Similar', 'Regulado', '10,00', o.hospital ?? 'Não', o.tarja];
}

const CMED = [
  CMED_HEADER,
  // Registro ativo
  cmedRow({ substance: 'CLONAZEPAM', lab: 'BIOPAS BRASIL PRODUTOS FARMACEUTICOS LTDA', ggrem: '100', registry: '1897700150020', ean: ['7896000000011'], product: 'RIVOTRIL',
    presentation: '2 MG COM CT BL AL PLAS TRANS X 30', klass: 'N3A - ANTIEPILÉPTICOS', type: 'Novo', tarja: 'Tarja Preta' }),
  // Registro inativo na ANVISA → fora
  cmedRow({ substance: 'CLONAZEPAM', ggrem: '101', registry: '1152400110045', product: 'RIVOTRIL',
    presentation: '0,5 MG COM CT BL AL PLAS TRANS X 30', klass: 'N3A - ANTIEPILÉPTICOS', type: 'Novo', tarja: 'Tarja Preta' }),
  // Uso hospitalar → fora
  cmedRow({ substance: 'CEFTRIAXONA DISSÓDICA', ggrem: '102', registry: '1000000010011', product: 'CEFTRIAXONA',
    presentation: '1 G PO SOL INJ CX 50 FA VD TRANS', klass: 'J1D1 - CEFALOSPORINAS INJETÁVEIS', type: 'Genérico', hospital: 'Sim', tarja: 'Tarja Vermelha sob restrição' }),
  // Genérico antimicrobiano
  cmedRow({ substance: 'AMOXICILINA TRI-HIDRATADA', ggrem: '103', registry: '1046201200793', ean: ['7896714204079', '-'], product: 'AMOXICILINA',
    presentation: '500 MG CAP DURA CT BL AL PLAS TRANS X 15', klass: 'J1C1 - PENICILINAS ORAIS DE AMPLO ESPECTRO', type: 'Genérico', tarja: 'Tarja Vermelha sob restrição' }),
  // Tarja não informada: herda o tipo mais rigoroso da mesma substância (amoxicilina → antimicrobiano)
  cmedRow({ substance: 'AMOXICILINA TRI-HIDRATADA', ggrem: '104', registry: '1046201200794', product: 'AMOXIL',
    presentation: '50 MG/ML PO SUS OR CT FR VD AMB X 150 ML + COP', klass: 'J1C1 - PENICILINAS ORAIS DE AMPLO ESPECTRO', tarja: '- (*)' }),
  // Sem tarja, gotas, várias substâncias
  cmedRow({ substance: 'DIPIRONA', ggrem: '105', registry: '1046241100995', product: 'DIPIRONA',
    presentation: '500 MG/ML SOL OR CT FR GOT PLAS OPC X 20 ML', klass: 'N2B - ANALGÉSICOS NÃO NARCÓTICOS', type: 'Genérico', tarja: 'Tarja Sem Tarja' }),
  cmedRow({ substance: '21-ACETATO DE DEXAMETASONA;CLOTRIMAZOL', lab: 'BAYER S.A.', ggrem: '106', registry: '1705600230032', ean: ['7891106000956'], product: 'BAYCUTEN N',
    presentation: '10 MG/G + 0,443 MG/G CREM DERM CT BG AL X 40 G', klass: 'D7B2 - CORTICOESTERÓIDES ASSOCIADOS A ANTIMICOTICOS', type: 'Novo', tarja: 'Tarja Vermelha' }),
  // Mesmo GGREM repetido → uma entrada só
  cmedRow({ substance: 'DIPIRONA', ggrem: '105', registry: '1046241100995', product: 'DIPIRONA',
    presentation: '500 MG/ML SOL OR CT FR GOT PLAS OPC X 20 ML', klass: 'N2B', type: 'Genérico', tarja: 'Tarja Sem Tarja' }),
];

const ANVISA_CSV = [
  'TIPO_PRODUTO;NOME_PRODUTO;DATA_FINALIZACAO_PROCESSO;CATEGORIA_REGULATORIA;NUMERO_REGISTRO_PRODUTO;DATA_VENCIMENTO_REGISTRO;NUMERO_PROCESSO;CLASSE_TERAPEUTICA;EMPRESA_DETENTORA_REGISTRO;SITUACAO_REGISTRO;PRINCIPIO_ATIVO',
  '"MEDICAMENTO";"RIVOTRIL";"13/07/2026";"Novo";189770015;"082026";"1";"ANTICONVULSIVANTES";"31327287000192 - BIOPAS";"Ativo";"clonazepam"',
  '"MEDICAMENTO";"RIVOTRIL";"05/07/2021";"Novo";115240011;"082036";"2";"ANTICONVULSIVANTES";"53359824000119 - BLANVER";"Inativo";"clonazepam"',
  // Registro com uma linha inativa e outra ativa: conta como ativo
  '"MEDICAMENTO";"AMOXICILINA";"01/01/2020";"Genérico";104620120;"012030";"3";"PENICILINAS";"1 - BRAINFARMA";"Inativo";"amoxicilina"',
  '"MEDICAMENTO";"AMOXICILINA";"01/01/2021";"Genérico";104620120;"012030";"4";"PENICILINAS";"1 - BRAINFARMA";"Ativo";"amoxicilina"',
  '"MEDICAMENTO";"DIPIRONA";"01/01/2021";"Genérico";104624110;"012030";"5";"ANALGESICOS";"1 - BRAINFARMA";"Ativo";"dipirona"',
  '"MEDICAMENTO";"BAYCUTEN N";"01/01/2021";"Novo";170560023;"012030";"6";"CORTICOIDES";"1 - BAYER";"Ativo";"dexametasona, clotrimazol"',
  '"MEDICAMENTO";"CEFTRIAXONA";"01/01/2021";"Genérico";100000001;"012030";"7";"CEFALOSPORINAS";"1 - X";"Ativo";"ceftriaxona"',
  // Ativo e sem CMED → só nome
  '"MEDICAMENTO";"GUACO XAROPE";"01/01/2021";"Fitoterápico";123450001;"012030";"8";"EXPECTORANTES";"02932074000191 - HYPERA S.A.";"Ativo";"mikania glomerata"',
  '"MEDICAMENTO";"CLORIDRATO DE TIORIDAZINA (PORT. 344/98 LISTA C 1)";"01/01/2021";"Similar";103700356;"012030";"9";"NEUROLEPTICOS";"1 - TEUTO";"Ativo";"cloridrato de\ntioridazina"',
  // Gás medicinal: fica de fora
  '"MEDICAMENTO";"OXIGENIO";"01/01/2021";"Gases Medici";555550001;"012030";"10";"GASES";"1 - Y";"Ativo";"oxigenio"',
].join('\r\n');

describe('parseCsv', () => {
  it('lê ";" com aspas e quebra de linha dentro do campo', () => {
    const rows = parseCsv('a;b;c\r\n"1";"x;y";"linha\num"\n2;;\n');
    expect(rows).toEqual([['a', 'b', 'c'], ['1', 'x;y', 'linha\num'], ['2', '', '']]);
  });
});

describe('buildCatalog (cruzamento CMED × ANVISA)', () => {
  const anvisa = parseCsv(ANVISA_CSV);
  const { file, stats } = buildCatalog(CMED, anvisa, { version: '2026-12', generatedAt: '2026-12-17T00:00:00.000Z' });
  const byId = new Map(file.entries.map((e) => [e.id, e]));

  it('filtra hospitalar e registro inativo, tira repetidos', () => {
    expect(byId.has('cmed:101')).toBe(false); // Rivotril 0,5 mg: registro 115240011 inativo
    expect(byId.has('cmed:102')).toBe(false); // hospitalar
    expect(stats.skippedHospital).toBe(1);
    expect(stats.skippedInactive).toBe(1);
    expect(stats.skippedDuplicate).toBe(1);
    expect(stats.cmedEntries).toBe(5);
  });

  it('registro inativo entra só se a CMED diz que foi vendido no último ano', () => {
    const inactive = { substance: 'CLONAZEPAM', product: 'RIVOTRIL', presentation: '0,5 MG COM CT BL AL PLAS TRANS X 30', klass: 'N3A', tarja: 'Tarja Preta' };
    const rows = [
      [...CMED_HEADER, 'COMERCIALIZAÇÃO 2025'],
      [...cmedRow({ ...inactive, ggrem: '201', registry: '1152400110045' }), 'Sim'],
      [...cmedRow({ ...inactive, ggrem: '202', registry: '1152400110046' }), 'Não'],
      [...cmedRow({ ...inactive, ggrem: '203', registry: '9999999990011' }), 'Sim'], // a ANVISA não conhece o registro
    ];
    const sold = buildCatalog(rows, anvisa, { version: '2026-12', generatedAt: '2026-12-17T00:00:00.000Z' });
    expect(sold.file.entries.filter((e) => e.id.startsWith('cmed:')).map((e) => e.id)).toEqual(['cmed:201']);
    expect(sold.stats.skippedInactive).toBe(1);
    expect(sold.stats.skippedNotInAnvisa).toBe(1);
  });

  it('monta a entrada da CMED pelo contrato', () => {
    expect(byId.get('cmed:100')).toEqual({
      id: 'cmed:100',
      brand: 'Rivotril',
      activeIngredient: 'clonazepam',
      strength: '2 mg',
      form: 'Comprimido',
      unit: 'comprimido',
      packageSize: 30,
      packageLabel: 'caixa com 30',
      manufacturer: 'Biopas Brasil Produtos Farmaceuticos Ltda',
      generic: false,
      prescriptionType: 'CONTROLE_ESPECIAL',
      stripe: 'Tarja preta',
      barcodes: ['7896000000011'],
    });
  });

  it('amoxicilina é antimicrobiano; registro com linha ativa conta como ativo', () => {
    const amox = byId.get('cmed:103');
    expect(amox).toMatchObject({ brand: 'Amoxicilina', generic: true, prescriptionType: 'ANTIMICROBIANO', unit: 'capsula', packageSize: 15 });
    expect(amox?.barcodes).toEqual(['7896714204079']);
  });

  it('tarja "- (*)" herda o tipo da mesma substância, sem inventar tarja', () => {
    const amoxil = byId.get('cmed:104');
    expect(amoxil?.prescriptionType).toBe('ANTIMICROBIANO');
    expect(amoxil?.stripe).toBeUndefined();
    expect(amoxil).toMatchObject({ unit: 'ml', packageSize: 150 });
  });

  it('dipirona gotas: isento, sem tamanho de caixa', () => {
    expect(byId.get('cmed:105')).toMatchObject({ prescriptionType: 'ISENTO', stripe: 'Sem tarja', unit: 'gota', packageSize: null, packageLabel: 'frasco de 20 ml' });
  });

  it('várias substâncias viram "a + b"', () => {
    expect(byId.get('cmed:106')).toMatchObject({
      brand: 'Baycuten N',
      activeIngredient: '21-acetato de dexametasona + clotrimazol',
      strength: '10 mg/g + 0,443 mg/g',
      manufacturer: 'Bayer S.A.',
    });
  });

  it('ANVISA ativo sem CMED entra só pelo nome', () => {
    expect(byId.get('anvisa:123450001')).toEqual({
      id: 'anvisa:123450001',
      kind: 'name_only',
      brand: 'Guaco Xarope',
      activeIngredient: 'mikania glomerata',
      strength: '',
      form: '',
      unit: 'unidade',
      packageSize: null,
      packageLabel: '',
      manufacturer: 'Hypera S.A.',
      generic: false,
      prescriptionType: 'SIMPLES',
      barcodes: [],
    });
    expect(byId.get('anvisa:103700356')).toMatchObject({ brand: 'Cloridrato de Tioridazina', prescriptionType: 'CONTROLE_ESPECIAL' });
    expect(byId.has('anvisa:555550001')).toBe(false); // gás medicinal
    expect(byId.has('anvisa:189770015')).toBe(false); // tem CMED
    expect(byId.has('anvisa:100000001')).toBe(false); // tem CMED (mesmo que só hospitalar)
    expect(stats.nameOnly).toBe(2);
  });

  it('cabeçalho do arquivo e ordem estável por nome', () => {
    expect(file).toMatchObject({ version: '2026-12', generatedAt: '2026-12-17T00:00:00.000Z', source: 'ANVISA/CMED' });
    const brands = file.entries.map((e) => e.brand);
    expect(brands[0]).toBe('Amoxicilina');
    expect(brands[brands.length - 1]).toBe('Rivotril');
  });

  it('o JSON compacto volta ao mesmo objeto', () => {
    const json = encodeCatalog(file);
    expect(json).not.toMatch(/\n| {2}/);
    expect(json.length).toBeLessThan(JSON.stringify(file).length);
    expect(decodeCatalog(JSON.parse(json))).toEqual(file);
    // O formato por extenso também é aceito.
    expect(decodeCatalog(JSON.parse(JSON.stringify(file)))).toEqual(file);
  });
});

describe('versionFromFileName', () => {
  it('tira o mês do nome da planilha', () => {
    expect(versionFromFileName('Lista_PMC_20261209_150724390.xlsx')).toBe('2026-12');
    expect(versionFromFileName('lista.xlsx')).toBeNull();
  });
});
