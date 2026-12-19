import type { PrescriptionType } from '../../domain/types';
import type { CatalogEntry } from '../types';
import { parsePresentation } from './presentation';
import { classifyPrescription, isKnownTarja, isNo, PRESCRIPTION_RANK, registry9, validBarcodes } from './rules';
import { formatActiveIngredient, formatManufacturer, searchKey, sentenceCase, stripAccents, titleCase } from './text';

/**
 * Monta o catálogo a partir das duas planilhas (já lidas como tabelas de texto).
 * Regras em docs/CATALOGO.md.
 */

/** Entrada como sai do gerador: igual a CatalogEntry, mas a caixa pode ser desconhecida. */
export type BuiltEntry = Omit<CatalogEntry, 'packageSize'> & {
  packageSize: number | null;
  /** Só nas entradas da ANVISA sem apresentação na CMED (busca por nome). */
  kind?: 'name_only';
};

export interface CatalogFile {
  version: string;
  generatedAt: string;
  source: string;
  entries: BuiltEntry[];
}

export interface BuildStats {
  cmedRows: number;
  cmedEntries: number;
  nameOnly: number;
  skippedHospital: number;
  skippedInactive: number;
  skippedNotInAnvisa: number;
  skippedDuplicate: number;
  withPackageSize: number;
  formNotRecognized: number;
  /** Linhas com tarja "- (*)" (tipo de receita deduzido). */
  tarjaUnknown: number;
  byPrescription: Record<string, number>;
  /** Apresentações sem caixa reconhecida (amostra, para revisão). */
  noPackageSamples: string[];
}

export type Table = readonly (readonly unknown[])[];

function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function headerKey(name: string): string {
  return stripAccents(name).toUpperCase().replace(/\s+/g, ' ').trim();
}

/** Acha a linha de cabeçalho (a que tem todas as colunas pedidas) e devolve os índices. */
export function findColumns<K extends string>(
  table: Table,
  wanted: Record<K, string>,
): { headerRow: number; cols: Record<K, number> } {
  const limit = Math.min(table.length, 50);
  for (let r = 0; r < limit; r++) {
    const header = table[r].map((v) => headerKey(cell(v)));
    const cols = {} as Record<K, number>;
    let ok = true;
    for (const key of Object.keys(wanted) as K[]) {
      const target = headerKey(wanted[key]);
      let idx = header.indexOf(target);
      if (idx < 0) idx = header.findIndex((h) => h.startsWith(target));
      if (idx < 0) {
        ok = false;
        break;
      }
      cols[key] = idx;
    }
    if (ok) return { headerRow: r, cols };
  }
  throw new Error(`Cabeçalho não encontrado. Colunas esperadas: ${Object.values(wanted).join(', ')}`);
}

const CMED_COLUMNS = {
  substance: 'SUBSTÂNCIA',
  lab: 'LABORATÓRIO',
  ggrem: 'CÓDIGO GGREM',
  registry: 'REGISTRO',
  ean1: 'EAN 1',
  ean2: 'EAN 2',
  ean3: 'EAN 3',
  product: 'PRODUTO',
  presentation: 'APRESENTAÇÃO',
  therapeuticClass: 'CLASSE TERAPÊUTICA',
  productType: 'TIPO DE PRODUTO',
  hospital: 'RESTRIÇÃO HOSPITALAR',
  tarja: 'TARJA',
} as const;

const ANVISA_COLUMNS = {
  productType: 'TIPO_PRODUTO',
  name: 'NOME_PRODUTO',
  category: 'CATEGORIA_REGULATORIA',
  registry: 'NUMERO_REGISTRO_PRODUTO',
  company: 'EMPRESA_DETENTORA_REGISTRO',
  status: 'SITUACAO_REGISTRO',
  ingredient: 'PRINCIPIO_ATIVO',
} as const;

/** Categorias da ANVISA que não fazem sentido para uso em casa (truncadas na planilha). */
const NAME_ONLY_EXCLUDED = ['GASES MEDICI', 'RADIOFARMACO', 'PRODUTO DE T'];

/** Registros com pelo menos uma linha "Ativo" nos dados abertos da ANVISA. */
export function activeRegistries(anvisa: Table): Set<string> {
  const { headerRow, cols } = findColumns(anvisa, { registry: ANVISA_COLUMNS.registry, status: ANVISA_COLUMNS.status });
  const out = new Set<string>();
  for (let r = headerRow + 1; r < anvisa.length; r++) {
    const row = anvisa[r];
    if (headerKey(cell(row[cols.status])) !== 'ATIVO') continue;
    const reg = registry9(row[cols.registry]);
    if (reg) out.add(reg);
  }
  return out;
}

/** Uma linha da CMED → entrada do catálogo (sem filtros). */
export function cmedRowToEntry(
  row: readonly unknown[],
  cols: Record<keyof typeof CMED_COLUMNS, number>,
  bySubstance?: ReadonlyMap<string, PrescriptionType>,
): BuiltEntry {
  const parsed = parsePresentation(cell(row[cols.presentation]));
  const generic = headerKey(cell(row[cols.productType])).startsWith('GENERICO');
  const product = cell(row[cols.product]);
  const rx = classifyPrescription(
    cell(row[cols.tarja]),
    cell(row[cols.therapeuticClass]),
    bySubstance?.get(substanceKey(row[cols.substance])),
  );
  const entry: BuiltEntry = {
    id: `cmed:${cell(row[cols.ggrem])}`,
    brand: generic ? sentenceCase(product) : titleCase(product),
    activeIngredient: formatActiveIngredient(cell(row[cols.substance])),
    strength: parsed.strength,
    form: parsed.form,
    unit: parsed.unit,
    packageSize: parsed.packageSize,
    packageLabel: parsed.packageLabel,
    manufacturer: formatManufacturer(cell(row[cols.lab])),
    generic,
    prescriptionType: rx.prescriptionType,
    barcodes: validBarcodes([row[cols.ean1], row[cols.ean2], row[cols.ean3]]),
  };
  if (rx.stripe) entry.stripe = rx.stripe;
  return entry;
}

function substanceKey(value: unknown): string {
  return headerKey(cell(value));
}

/**
 * Para cada substância, o tipo de receita mais rigoroso entre as linhas da CMED que informam a tarja.
 * Usado nas linhas com tarja "- (*)" (não informada).
 */
export function prescriptionBySubstance(cmed: Table): Map<string, PrescriptionType> {
  const { headerRow, cols } = findColumns(cmed, CMED_COLUMNS);
  const out = new Map<string, PrescriptionType>();
  for (let r = headerRow + 1; r < cmed.length; r++) {
    const row = cmed[r];
    if (!isKnownTarja(row[cols.tarja])) continue;
    const key = substanceKey(row[cols.substance]);
    if (!key) continue;
    const { prescriptionType } = classifyPrescription(cell(row[cols.tarja]), cell(row[cols.therapeuticClass]));
    const current = out.get(key);
    if (!current || PRESCRIPTION_RANK[prescriptionType] > PRESCRIPTION_RANK[current]) out.set(key, prescriptionType);
  }
  return out;
}

/** Nome do produto na ANVISA sem a observação da Portaria 344 ("(PORT. 344/98 LISTA C 1)"). */
function cleanAnvisaName(name: string): { name: string; controlled: boolean } {
  const controlled = /PORT\.?\s*344/i.test(name);
  const clean = name.replace(/\((?:[^()]*\b(?:PORT|LISTA)\b[^()]*)\)/gi, ' ').replace(/\s+/g, ' ').trim();
  return { name: clean, controlled };
}

/** Linha da ANVISA (ativa, sem CMED) → entrada só para busca por nome. */
export function anvisaRowToNameOnly(
  row: readonly unknown[],
  cols: Record<keyof typeof ANVISA_COLUMNS, number>,
  registry: string,
): BuiltEntry {
  const category = headerKey(cell(row[cols.category]));
  const { name, controlled } = cleanAnvisaName(cell(row[cols.name]));
  const generic = category.startsWith('GENERICO');
  return {
    id: `anvisa:${registry}`,
    kind: 'name_only',
    brand: generic ? sentenceCase(name) : titleCase(name),
    activeIngredient: formatActiveIngredient(cell(row[cols.ingredient]).replace(/,\s+/g, ';')),
    strength: '',
    form: '',
    unit: 'unidade',
    packageSize: null,
    packageLabel: '',
    manufacturer: formatManufacturer(cell(row[cols.company])),
    generic,
    // Sem a tarja da CMED: controlado se a ANVISA marca Portaria 344; notificação simplificada
    // ("BAIXO RISCO") é isenta; o resto fica como receita simples (lado seguro).
    prescriptionType: controlled ? 'CONTROLE_ESPECIAL' : category === 'BAIXO RISCO' ? 'ISENTO' : 'SIMPLES',
    barcodes: [],
  };
}

export interface BuildOptions {
  version: string;
  generatedAt?: string;
  /** Quantas apresentações sem caixa guardar no resumo. */
  sampleLimit?: number;
}

export function buildCatalog(cmed: Table, anvisa: Table, options: BuildOptions): { file: CatalogFile; stats: BuildStats } {
  const active = activeRegistries(anvisa);
  const { headerRow, cols } = findColumns(cmed, CMED_COLUMNS);
  const bySubstance = prescriptionBySubstance(cmed);

  const stats: BuildStats = {
    cmedRows: 0,
    cmedEntries: 0,
    nameOnly: 0,
    skippedHospital: 0,
    skippedInactive: 0,
    skippedNotInAnvisa: 0,
    skippedDuplicate: 0,
    withPackageSize: 0,
    formNotRecognized: 0,
    tarjaUnknown: 0,
    byPrescription: {},
    noPackageSamples: [],
  };
  const sampleLimit = options.sampleLimit ?? 60;

  const cmedRegistries = new Set<string>();
  const anvisaKnown = new Set<string>();
  {
    const a = findColumns(anvisa, { registry: ANVISA_COLUMNS.registry });
    for (let r = a.headerRow + 1; r < anvisa.length; r++) {
      const reg = registry9(anvisa[r][a.cols.registry]);
      if (reg) anvisaKnown.add(reg);
    }
  }

  // Coluna "COMERCIALIZAÇÃO <ano>" (o ano muda a cada lista); opcional.
  const sold = cmed[headerRow].findIndex((v) => headerKey(cell(v)).startsWith('COMERCIALIZACAO'));

  const entries: BuiltEntry[] = [];
  const seen = new Set<string>();
  for (let r = headerRow + 1; r < cmed.length; r++) {
    const row = cmed[r];
    const presentation = cell(row[cols.presentation]);
    const ggrem = cell(row[cols.ggrem]);
    if (!presentation || !ggrem) continue;
    stats.cmedRows++;
    const reg = registry9(row[cols.registry]);
    if (reg) cmedRegistries.add(reg);
    if (!isNo(row[cols.hospital])) {
      stats.skippedHospital++;
      continue;
    }
    // Registro inativo na ANVISA mas vendido no último ano (troca de titular, como o Rivotril 0,5 mg):
    // a caixa ainda está nas casas e farmácias, então entra.
    const stillSold = sold >= 0 && headerKey(cell(row[sold])) === 'SIM';
    if (!reg || (!active.has(reg) && !(stillSold && anvisaKnown.has(reg)))) {
      if (reg && anvisaKnown.has(reg)) stats.skippedInactive++;
      else stats.skippedNotInAnvisa++;
      continue;
    }
    const entry = cmedRowToEntry(row, cols, bySubstance);
    if (!isKnownTarja(row[cols.tarja])) stats.tarjaUnknown++;
    if (seen.has(entry.id)) {
      stats.skippedDuplicate++;
      continue;
    }
    seen.add(entry.id);
    entries.push(entry);
    stats.cmedEntries++;
    if (entry.packageSize !== null) stats.withPackageSize++;
    else if (stats.noPackageSamples.length < sampleLimit) stats.noPackageSamples.push(presentation);
    if (!entry.form) stats.formNotRecognized++;
    stats.byPrescription[entry.prescriptionType] = (stats.byPrescription[entry.prescriptionType] ?? 0) + 1;
  }

  // ANVISA ativo sem nenhuma linha na CMED → só nome.
  const a = findColumns(anvisa, ANVISA_COLUMNS);
  for (let r = a.headerRow + 1; r < anvisa.length; r++) {
    const row = anvisa[r];
    if (headerKey(cell(row[a.cols.status])) !== 'ATIVO') continue;
    if (headerKey(cell(row[a.cols.productType])) !== 'MEDICAMENTO') continue;
    const category = headerKey(cell(row[a.cols.category]));
    if (NAME_ONLY_EXCLUDED.some((c) => category.startsWith(c))) continue;
    const reg = registry9(row[a.cols.registry]);
    if (!reg || cmedRegistries.has(reg)) continue;
    const id = `anvisa:${reg}`;
    if (seen.has(id)) continue;
    const entry = anvisaRowToNameOnly(row, a.cols, reg);
    if (!entry.brand) continue;
    seen.add(id);
    entries.push(entry);
    stats.nameOnly++;
  }

  // Ordem estável entre meses: nome, concentração, id.
  entries.sort((x, y) => {
    const a1 = searchKey(x.brand);
    const b1 = searchKey(y.brand);
    if (a1 !== b1) return a1 < b1 ? -1 : 1;
    if (x.strength !== y.strength) return x.strength < y.strength ? -1 : 1;
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
  });

  return {
    file: {
      version: options.version,
      generatedAt: options.generatedAt ?? new Date().toISOString(),
      source: 'ANVISA/CMED',
      entries,
    },
    stats,
  };
}

/** "Lista_PMC_20261209_150724390.xlsx" → "2026-12". */
export function versionFromFileName(fileName: string): string | null {
  const m = fileName.match(/(20\d{2})(0[1-9]|1[0-2])\d{2}/);
  return m ? `${m[1]}-${m[2]}` : null;
}
