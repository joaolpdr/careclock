import { formatQuantity, normalizePresentation, parsePresentation, parseQuantity } from '../presentation';

/**
 * Apresentações reais da lista CMED (Lista PMC, dez/2026), copiadas como estão na planilha
 * (inclusive os espaços duplos e erros de digitação).
 * Colunas: apresentação → [concentração, forma, unidade, tamanho da caixa, rótulo].
 */
const CASES: [string, [string, string, string, number | null, string]][] = [
  // Comprimidos
  ['10 MG COM REV CT BL AL AL X 30', ['10 mg', 'Comprimido revestido', 'comprimido', 30, 'caixa com 30']],
  ['0,5 MG COM CT BL AL PLAS TRANS X 30', ['0,5 mg', 'Comprimido', 'comprimido', 30, 'caixa com 30']],
  ['50 MCG COM CT BL AL PLAS TRANS X 30', ['50 mcg', 'Comprimido', 'comprimido', 30, 'caixa com 30']],
  ['500 MG COM REV LIB PROL CT BL AL PLAS ACLAR/PVC/PVDC TRANS X 30', ['500 mg', 'Comprimido revestido de liberação prolongada', 'comprimido', 30, 'caixa com 30']],
  ['10 MG COM CT 2 BL AL PLAS AMB X 15', ['10 mg', 'Comprimido', 'comprimido', 30, 'caixa com 30']],
  ['1,50MG COM LIB PROL CT BL AL AL X 30', ['1,5 mg', 'Comprimido de liberação prolongada', 'comprimido', 30, 'caixa com 30']],
  ['4 MG COM ORODISP CT BL AL AL X  30', ['4 mg', 'Comprimido orodispersível', 'comprimido', 30, 'caixa com 30']],
  ['10 MG COM SUBL CT BL AL AL X 10', ['10 mg', 'Comprimido sublingual', 'comprimido', 10, 'caixa com 10']],
  ['40 MG COM REV LIB RETARD CT BL AL AL X 28', ['40 mg', 'Comprimido revestido de liberação retardada', 'comprimido', 28, 'caixa com 28']],
  ['45 MG COM CT BL AL ALX 90', ['45 mg', 'Comprimido', 'comprimido', 90, 'caixa com 90']],
  ['250 MG COM REV CT BL AL PLAS PVC+PVDC TRANS X 3', ['250 mg', 'Comprimido revestido', 'comprimido', 3, 'caixa com 3']],
  ['100 MG COM REV CT FR PLAS PEAD OPC X 30', ['100 mg', 'Comprimido revestido', 'comprimido', 30, 'caixa com 30']],
  ['500.000 UI DRG CT  ENV AL X 16', ['500.000 UI', 'Drágea', 'comprimido', 16, 'caixa com 16']],
  // Combinações
  ['(50 + 1000) MG COM REV CT BL AL AL X 14', ['50 + 1000 mg', 'Comprimido revestido', 'comprimido', 14, 'caixa com 14']],
  ['875 MG + 125 MG COM REV CT BL AL/ AL X 12', ['875 mg + 125 mg', 'Comprimido revestido', 'comprimido', 12, 'caixa com 12']],
  ['(3,00 + 0,02) MG COM REV CT BL AL PLAS PVC/PVDC TRANS X 72', ['3 + 0,02 mg', 'Comprimido revestido', 'comprimido', 72, 'caixa com 72']],
  // Cápsulas
  ['500 MG CAP DURA CT BL AL PLAS TRANS X 21', ['500 mg', 'Cápsula dura', 'capsula', 21, 'caixa com 21']],
  ['20 MG CAP DURA LIB RETARD CT BL AL PLAS PVC TRANS X 14', ['20 mg', 'Cápsula dura de liberação retardada', 'capsula', 14, 'caixa com 14']],
  ['200 MG CAP MOLE CT BL AL PLAS PVC/PVDC TRANS X 30', ['200 mg', 'Cápsula mole', 'capsula', 30, 'caixa com 30']],
  ['12 MCG CAP DURA PO INAL CT FR PLAS OPC X 30 C/ INALADOR', ['12 mcg', 'Cápsula dura com pó para inalação', 'capsula', 30, 'caixa com 30']],
  // Gotas: dose em gotas, a caixa não diz quantas
  ['500 MG/ML SOL OR CT FR GOT PLAS OPC X 20 ML', ['500 mg/ml', 'Solução oral em gotas', 'gota', null, 'frasco de 20 ml']],
  ['2,5 MG/ML SOL OR CT FR VD CGT X 20 ML', ['2,5 mg/ml', 'Solução oral em gotas', 'gota', null, 'frasco de 20 ml']],
  ['4 MG/ML SOL GOT OR CT FR GOT VD AMB X 20 ML', ['4 mg/ml', 'Solução oral em gotas', 'gota', null, 'frasco de 20 ml']],
  ['2 MG/ML SOL OFT CT FR GOT PLAS PEAD/PEBD OPC X 10 ML', ['2 mg/ml', 'Solução oftálmica', 'gota', null, 'frasco de 10 ml']],
  // Líquidos orais em ml
  ['5 MG/ML XPE CT FR VD AMB X 120 ML + COP', ['5 mg/ml', 'Xarope', 'ml', 120, 'frasco de 120 ml']],
  ['(0,4 + 1) MG/ML XPE CT FR VD AMB X 120 ML + COP', ['0,4 + 1 mg/ml', 'Xarope', 'ml', 120, 'frasco de 120 ml']],
  ['50 MG/ML PO SUS OR CT FR VD AMB X 60 ML + COP', ['50 mg/ml', 'Pó para suspensão oral', 'ml', 60, 'frasco de 60 ml']],
  ['80 MG/ML + 11,4 MG/ML PÓ P/ SUS OR CT FR VD AMB X 70 ML + SER DOSAD + CP MED', ['80 mg/ml + 11,4 mg/ml', 'Pó para suspensão oral', 'ml', 70, 'frasco de 70 ml']],
  ['SOL OR CT FR VD AMB X 150 ML', ['', 'Solução oral', 'ml', 150, 'frasco de 150 ml']],
  ['(50 + 53 + 40) MG/ML SOL OR CT 30 FLAC PLAS PP TRANS X 10 ML SABOR MORANGO', ['50 + 53 + 40 mg/ml', 'Solução oral', 'unidade', 30, 'caixa com 30 flaconetes de 10 ml']],
  // Embalagem hospitalar / fracionável: sem número
  ['40 MG/ML SUS OR CX 50 FR PLAS OPC X 10 ML', ['40 mg/ml', 'Suspensão oral', 'ml', null, 'caixa com 50 frascos de 10 ml']],
  ['20 MG/ML SOL OR CX 50 FR GOT PLAS OPC X 20 ML (EMB HOSP)', ['20 mg/ml', 'Solução oral em gotas', 'gota', null, 'caixa com 50 frascos de 20 ml (hospitalar)']],
  ['20 MG COM REV CT BL AL PLAS PVC TRANS X 40 EMB FRAC', ['20 mg', 'Comprimido revestido', 'comprimido', null, 'caixa com 40 (fracionável)']],
  ['8 MG COM ORODISP CT BL AL/AL X 60 (EMB FRAC)', ['8 mg', 'Comprimido orodispersível', 'comprimido', null, 'caixa com 60 (fracionável)']],
  // Creme, pomada, gel (em g)
  ['10 MG/G + 0,443 MG/G CREM DERM CT BG AL X 40 G', ['10 mg/g + 0,443 mg/g', 'Creme dermatológico', 'aplicacao', null, 'bisnaga de 40 g']],
  ['(5 MG + 250 UI)/G POM DERM CT BG AL X 15 G', ['(5 mg + 250 UI)/g', 'Pomada dermatológica', 'aplicacao', null, 'bisnaga de 15 g']],
  ['11,6 MG/G GEL CT BG AL X 60 G', ['11,6 mg/g', 'Gel', 'aplicacao', null, 'bisnaga de 60 g']],
  ['25.000 UI/G CREM VAG CT BG AL X 60 G + 14 APLIC', ['25.000 UI/g', 'Creme vaginal', 'aplicacao', null, 'bisnaga de 60 g']],
  ['1,0 MG/G PAST CT BG AL X 10 G', ['1 mg/g', 'Pasta', 'aplicacao', null, 'bisnaga de 10 g']],
  ['50 MG/ML SOL CAPI CT FR SPR PLAS PEAD OPC X 25 ML + EXTENSOR', ['50 mg/ml', 'Solução capilar', 'aplicacao', null, 'frasco de 25 ml']],
  // Injetáveis: conta ampolas/seringas; caneta e frasco multidose ficam sem número
  ['10 MG/ML SOL INJ CT 5 AMP VD AMB X 2 ML', ['10 mg/ml', 'Solução injetável', 'unidade', 5, 'caixa com 5 ampolas de 2 ml']],
  ['162 MG SOL INJ SC CT 4 SER PREENC VD TRANS X 0,9 ML', ['162 mg', 'Solução injetável', 'unidade', 4, 'caixa com 4 seringas de 0,9 ml']],
  ['50 MG/ML SOL INJ CT BL X 6 SER PREENC PLAS TRANS X 0,8 ML + 2 LEN ALCOOL', ['50 mg/ml', 'Solução injetável', 'unidade', 6, 'caixa com 6 seringas de 0,8 ml']],
  ['100 MG/ML SOL. INJ. CX 1 SER VD TRANS X 0,2 ML', ['100 mg/ml', 'Solução injetável', 'unidade', 1, 'caixa com 1 seringa de 0,2 ml']],
  ['100 UI/ML SOL INJ CT 2 CAR VD TRANS X 3 ML', ['100 UI/ml', 'Solução injetável', 'unidade', null, 'caixa com 2 carpules de 3 ml']],
  ['100 UI/ML SOL INJ CT 1 FA VD INC X 10 ML', ['100 UI/ml', 'Solução injetável', 'unidade', null, 'caixa com 1 frasco-ampola de 10 ml']],
  ['40 MG PÓ LIOF SOL INJ CT 50 FA VD TRANS', ['40 mg', 'Pó liofilizado para solução injetável', 'unidade', 50, 'caixa com 50 frascos-ampola']],
  ['PO LIOF INJ CT 5 BL 10 FA VD INC + 50 AMP VD INC DIL X 2,5 ML', ['', 'Pó liofilizado injetável', 'unidade', 50, 'caixa com 50 frascos-ampola']],
  // Aerossol, spray, adesivo, óvulo, sachês
  ['250 MCG/DOSE SOL AER CT TB AL + DISPOSITIVO ORAL X 200 DOSES', ['250 mcg/dose', 'Solução aerossol', 'aplicacao', 200, 'tubo com 200 doses']],
  ['50 MCG SUS SPR NAS CT FR SPR PLAS PET AMB X 200 ACION', ['50 mcg', 'Suspensão spray nasal', 'aplicacao', 200, 'frasco com 200 doses']],
  ['50 MCG/DOSE SUS AQUOSA NAS CT FR PLAS OPC X 6 ML(120 DOSES)', ['50 mcg/dose', 'Suspensão aquosa nasal', 'aplicacao', 120, 'frasco com 120 doses']],
  ['9 MG ADES TRANSD CT ENV PAP/PLAS PET/AL/PAN X 7', ['9 mg', 'Adesivo transdérmico', 'unidade', 7, 'caixa com 7']],
  ['600 MG OVL VAG CT BL AL PLAS PVC/ PVDC TRANS X 1 + APLIC', ['600 mg', 'Óvulo vaginal', 'unidade', 1, 'caixa com 1']],
  ['(462+90+438) MG/G PO EFEV CT 50 ENV AL PLAS PES X 5 G (LARANJA)', ['462 + 90 + 438 mg/g', 'Pó efervescente', 'unidade', 50, 'caixa com 50 envelopes de 5 g']],
  ['5,631 G GRAN SOL OR CT ENV PLAS PEBD/AL/PLAS PEBD/PAP OPC', ['5,631 g', 'Granulado para solução oral', 'unidade', 1, 'caixa com 1 envelope']],
  // Kits: mais de um produto na caixa
  ['50 MG COM REV + 100 MG COM REV + 200 COM REV CT  BL AL PLAS PVC/PCTFE TRANS X 14 + 14 + 14', ['50 mg', 'Comprimido revestido', 'comprimido', null, 'kit com mais de um item']],
  ['0,06 MG + 0,015 MG COM REV CT BL AL PLAS TRANS X 24 + 4 COM REV INERTE', ['0,06 mg + 0,015 mg', 'Comprimido revestido', 'comprimido', null, 'kit com mais de um item']],
  ['12 MCG PO ENCAP P/INAL CT BL AL/AL X 60 + 200 MCG PO ENCAP P/INAL CT BL AL PLAS X 60', ['12 mcg', 'Pó encapsulado para inalação', 'aplicacao', null, 'kit com mais de um item']],
  // Sem "X": não inventa número
  ['9,0 MG COM REV LIB PROL CT BL AL/AL 28', ['9 mg', 'Comprimido revestido de liberação prolongada', 'comprimido', null, '']],
];

describe('parsePresentation (apresentações reais da CMED)', () => {
  it('tem ao menos 40 casos reais', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(40);
  });

  it.each(CASES)('%s', (raw, [strength, form, unit, packageSize, packageLabel]) => {
    const p = parsePresentation(raw);
    expect({ strength: p.strength, form: p.form, unit: p.unit, packageSize: p.packageSize, packageLabel: p.packageLabel })
      .toEqual({ strength, form, unit, packageSize, packageLabel });
  });

  it('marca forma não reconhecida e não inventa caixa', () => {
    const p = parsePresentation('0,75 MG CT BL AL PLAS TRANS X 2');
    expect(p.formRecognized).toBe(false);
    expect(p.packageSize).toBeNull();
  });

  it('aguenta texto vazio', () => {
    expect(parsePresentation('')).toMatchObject({ strength: '', form: '', packageSize: null, packageLabel: '' });
  });
});

describe('normalizePresentation', () => {
  it('separa número de unidade, tira acento e arruma "+" e "/"', () => {
    expect(normalizePresentation('5MG  PÓ  P/ SUS OR X30')).toBe('5 MG PO P/SUS OR X 30');
    expect(normalizePresentation('20 MG/G+ 0,5 MG / G')).toBe('20 MG/G + 0,5 MG/G');
  });

  it('não confunde material "PVC+PVDC" com kit', () => {
    expect(normalizePresentation('BL AL PLAS PVC+PVDC TRANS')).toBe('BL AL PLAS PVC/PVDC TRANS');
  });
});

describe('quantidades', () => {
  it('lê vírgula decimal e ponto de milhar', () => {
    expect(parseQuantity('1,5')).toBe(1.5);
    expect(parseQuantity('1.000')).toBe(1000);
    expect(parseQuantity('0')).toBeNull();
    expect(parseQuantity('X')).toBeNull();
  });

  it('escreve em português', () => {
    expect(formatQuantity(0.9)).toBe('0,9');
    expect(formatQuantity(120)).toBe('120');
  });
});
