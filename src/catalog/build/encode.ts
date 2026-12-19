import type { DosageUnit, PrescriptionType } from '../../domain/types';
import type { BuiltEntry, CatalogFile } from './assemble';

/**
 * Formato gravado em assets/catalog/catalogo.json.
 *
 * Com as chaves por extenso o arquivo passa de 8 MB; por isso cada entrada usa chaves de uma letra
 * e omite valores vazios ou padrão (texto vazio, `null`, `false`, lista vazia). O cabeçalho
 * (`version`, `generatedAt`, `source`) fica igual ao contrato, mais `encoding: "short-keys-1"`.
 * `decodeCatalog` devolve exatamente o objeto do contrato (docs/CATALOGO.md).
 */
export const CATALOG_ENCODING = 'short-keys-1';

/** Chave por extenso → chave curta. */
export const SHORT_KEYS = {
  id: 'i',
  brand: 'b',
  activeIngredient: 'a',
  strength: 's',
  form: 'f',
  unit: 'u',
  packageSize: 'n',
  packageLabel: 'l',
  manufacturer: 'm',
  generic: 'g',
  prescriptionType: 'p',
  stripe: 't',
  barcodes: 'c',
  kind: 'k',
} as const satisfies Record<keyof BuiltEntry, string>;

type ShortKey = (typeof SHORT_KEYS)[keyof typeof SHORT_KEYS];
export type EncodedEntry = Partial<Record<ShortKey, unknown>>;

export interface EncodedCatalogFile {
  version: string;
  generatedAt: string;
  source: string;
  encoding: typeof CATALOG_ENCODING;
  entries: EncodedEntry[];
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === '' || value === false || (Array.isArray(value) && value.length === 0);
}

export function encodeEntry(entry: BuiltEntry): EncodedEntry {
  const out: EncodedEntry = {};
  for (const key of Object.keys(SHORT_KEYS) as (keyof BuiltEntry)[]) {
    const value = entry[key];
    if (!isEmpty(value)) out[SHORT_KEYS[key]] = value;
  }
  return out;
}

export function decodeEntry(e: EncodedEntry): BuiltEntry {
  const entry: BuiltEntry = {
    id: String(e.i ?? ''),
    brand: String(e.b ?? ''),
    activeIngredient: String(e.a ?? ''),
    strength: String(e.s ?? ''),
    form: String(e.f ?? ''),
    unit: (e.u ?? 'unidade') as DosageUnit,
    packageSize: typeof e.n === 'number' ? e.n : null,
    packageLabel: String(e.l ?? ''),
    manufacturer: String(e.m ?? ''),
    generic: e.g === true,
    prescriptionType: (e.p ?? 'SIMPLES') as PrescriptionType,
    barcodes: Array.isArray(e.c) ? e.c.map(String) : [],
  };
  if (typeof e.t === 'string') entry.stripe = e.t;
  if (e.k === 'name_only') entry.kind = 'name_only';
  return entry;
}

/** Objeto do contrato → texto JSON compacto (sem espaços). */
export function encodeCatalog(file: CatalogFile): string {
  const encoded: EncodedCatalogFile = {
    version: file.version,
    generatedAt: file.generatedAt,
    source: file.source,
    encoding: CATALOG_ENCODING,
    entries: file.entries.map(encodeEntry),
  };
  return JSON.stringify(encoded);
}

/** JSON já lido (do arquivo embutido ou baixado) → objeto do contrato. Aceita também o formato por extenso. */
export function decodeCatalog(data: unknown): CatalogFile {
  const raw = data as Partial<EncodedCatalogFile> & { entries?: unknown[] };
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.entries)) throw new Error('Catálogo inválido: falta "entries".');
  const entries = raw.encoding === CATALOG_ENCODING
    ? (raw.entries as EncodedEntry[]).map(decodeEntry)
    : (raw.entries as BuiltEntry[]);
  return {
    version: String(raw.version ?? ''),
    generatedAt: String(raw.generatedAt ?? ''),
    source: String(raw.source ?? ''),
    entries,
  };
}
