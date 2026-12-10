import type { CatalogEntry } from './types';

/**
 * AMOSTRA para desenvolvimento — NÃO é o catálogo oficial.
 *
 * O PRD (RF-05/RF-06, Open Questions) ainda precisa definir a fonte oficial (lista CMED/ANVISA),
 * se ela traz código de barras e tarja, e a licença de uso. Até lá, o app usa esta amostra:
 * - nomes, concentrações e embalagens seguem apresentações comuns no Brasil;
 * - os códigos de barras são FICTÍCIOS (prefixo 000) e só servem para testar o fluxo de leitura.
 *   Uma caixa real não será encontrada e cairá no caminho "Digitar o nome", como esperado.
 */
export const SAMPLE_CATALOG: CatalogEntry[] = [
  {
    id: 'rivotril-0.5-cp-30', brand: 'Rivotril', activeIngredient: 'clonazepam', strength: '0,5 mg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 30, packageLabel: 'caixa com 30', manufacturer: 'Roche',
    generic: false, prescriptionType: 'CONTROLE_ESPECIAL', stripe: 'Tarja preta', barcodes: ['0000000000017'],
  },
  {
    id: 'rivotril-2-cp-30', brand: 'Rivotril', activeIngredient: 'clonazepam', strength: '2 mg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 30, packageLabel: 'caixa com 30', manufacturer: 'Roche',
    generic: false, prescriptionType: 'CONTROLE_ESPECIAL', stripe: 'Tarja preta', barcodes: ['0000000000024'],
  },
  {
    id: 'rivotril-2.5-gt-20', brand: 'Rivotril', activeIngredient: 'clonazepam', strength: '2,5 mg/ml',
    form: 'Gotas', unit: 'gota', packageSize: 500, packageLabel: 'frasco de 20 ml', manufacturer: 'Roche',
    generic: false, prescriptionType: 'CONTROLE_ESPECIAL', stripe: 'Tarja preta', barcodes: ['0000000000031'],
  },
  {
    id: 'clonazepam-0.5-cp-30-ems', brand: 'Clonazepam', activeIngredient: 'clonazepam', strength: '0,5 mg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 30, packageLabel: 'caixa com 30', manufacturer: 'EMS',
    generic: true, prescriptionType: 'CONTROLE_ESPECIAL', stripe: 'Tarja preta', barcodes: ['0000000000048'],
  },
  {
    id: 'clonazepam-2-cp-30-germed', brand: 'Clonazepam', activeIngredient: 'clonazepam', strength: '2 mg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 30, packageLabel: 'caixa com 30', manufacturer: 'Germed',
    generic: true, prescriptionType: 'CONTROLE_ESPECIAL', stripe: 'Tarja preta', barcodes: ['0000000000055'],
  },
  {
    id: 'puran-50-cp-30', brand: 'Puran T4', activeIngredient: 'levotiroxina sódica', strength: '50 mcg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 30, packageLabel: 'caixa com 30', manufacturer: 'Sanofi',
    generic: false, prescriptionType: 'SIMPLES', stripe: 'Tarja vermelha', barcodes: ['0000000000062'],
  },
  {
    id: 'levotiroxina-50-cp-30', brand: 'Levotiroxina sódica', activeIngredient: 'levotiroxina sódica', strength: '50 mcg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 30, packageLabel: 'caixa com 30', manufacturer: 'Merck',
    generic: true, prescriptionType: 'SIMPLES', stripe: 'Tarja vermelha', barcodes: ['0000000000079'],
  },
  {
    id: 'glifage-850-cp-30', brand: 'Glifage', activeIngredient: 'metformina', strength: '850 mg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 30, packageLabel: 'caixa com 30', manufacturer: 'Merck',
    generic: false, prescriptionType: 'SIMPLES', stripe: 'Tarja vermelha', barcodes: ['0000000000086'],
  },
  {
    id: 'glifage-xr-500-cp-30', brand: 'Glifage XR', activeIngredient: 'metformina', strength: '500 mg',
    form: 'Comprimido de liberação prolongada', unit: 'comprimido', packageSize: 30, packageLabel: 'caixa com 30',
    manufacturer: 'Merck', generic: false, prescriptionType: 'SIMPLES', stripe: 'Tarja vermelha', barcodes: ['0000000000093'],
  },
  {
    id: 'metformina-850-cp-30', brand: 'Metformina', activeIngredient: 'metformina', strength: '850 mg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 30, packageLabel: 'caixa com 30', manufacturer: 'EMS',
    generic: true, prescriptionType: 'SIMPLES', stripe: 'Tarja vermelha', barcodes: ['0000000000109'],
  },
  {
    id: 'losartana-50-cp-30', brand: 'Losartana potássica', activeIngredient: 'losartana potássica', strength: '50 mg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 30, packageLabel: 'caixa com 30', manufacturer: 'Medley',
    generic: true, prescriptionType: 'SIMPLES', stripe: 'Tarja vermelha', barcodes: ['0000000000116'],
  },
  {
    id: 'amoxicilina-250-susp-150', brand: 'Amoxicilina', activeIngredient: 'amoxicilina', strength: '250 mg/5 ml',
    form: 'Suspensão oral', unit: 'ml', packageSize: 150, packageLabel: 'frasco de 150 ml', manufacturer: 'EMS',
    generic: true, prescriptionType: 'ANTIMICROBIANO', stripe: 'Tarja vermelha', barcodes: ['0000000000123'],
  },
  {
    id: 'amoxicilina-500-cap-21', brand: 'Amoxicilina', activeIngredient: 'amoxicilina', strength: '500 mg',
    form: 'Cápsula', unit: 'capsula', packageSize: 21, packageLabel: 'caixa com 21', manufacturer: 'Eurofarma',
    generic: true, prescriptionType: 'ANTIMICROBIANO', stripe: 'Tarja vermelha', barcodes: ['0000000000130'],
  },
  {
    id: 'ibuprofeno-600-cp-20', brand: 'Ibuprofeno', activeIngredient: 'ibuprofeno', strength: '600 mg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 20, packageLabel: 'caixa com 20', manufacturer: 'Teuto',
    generic: true, prescriptionType: 'SIMPLES', stripe: 'Tarja vermelha', barcodes: ['0000000000147'],
  },
  {
    id: 'dipirona-500-cp-10', brand: 'Dipirona', activeIngredient: 'dipirona monoidratada', strength: '500 mg',
    form: 'Comprimido', unit: 'comprimido', packageSize: 10, packageLabel: 'caixa com 10', manufacturer: 'EMS',
    generic: true, prescriptionType: 'ISENTO', barcodes: ['0000000000154'],
  },
];
