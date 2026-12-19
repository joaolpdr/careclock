import type { DosageUnit, PrescriptionType } from '@/domain/types';

import { decodeCatalog } from './build/encode';
import type { CatalogEntry, CatalogFile } from './types';

const UNITS: readonly DosageUnit[] = ['comprimido', 'capsula', 'ml', 'gota', 'unidade', 'aplicacao'];
const PRESCRIPTIONS: readonly PrescriptionType[] = ['ISENTO', 'SIMPLES', 'CONTROLE_ESPECIAL', 'ANTIMICROBIANO'];

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Uma entrada do arquivo, com os campos que faltam preenchidos. Sem id ou sem nome, a entrada é ignorada. */
function readEntry(raw: unknown): CatalogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const id = text(e.id);
  const brand = text(e.brand);
  if (!id || !brand) return null;
  const nameOnly = e.kind === 'name_only';
  const size = typeof e.packageSize === 'number' && Number.isFinite(e.packageSize) && e.packageSize > 0 ? e.packageSize : null;
  const stripe = text(e.stripe);
  return {
    id,
    brand,
    activeIngredient: text(e.activeIngredient),
    strength: text(e.strength),
    form: text(e.form),
    unit: UNITS.includes(e.unit as DosageUnit) ? (e.unit as DosageUnit) : 'unidade',
    packageSize: nameOnly ? null : size,
    packageLabel: text(e.packageLabel),
    manufacturer: text(e.manufacturer),
    generic: e.generic === true,
    prescriptionType: PRESCRIPTIONS.includes(e.prescriptionType as PrescriptionType)
      ? (e.prescriptionType as PrescriptionType)
      : 'SIMPLES',
    ...(stripe ? { stripe } : {}),
    barcodes: Array.isArray(e.barcodes) ? e.barcodes.filter((b): b is string => typeof b === 'string') : [],
    kind: nameOnly ? 'name_only' : 'presentation',
  };
}

/** Lê o texto do catalogo.json. Lança erro se o arquivo não tem versão ou não tem entradas. */
export function parseCatalogFile(content: string): CatalogFile {
  // O arquivo vem com chaves curtas (docs/CATALOGO.md, "Formato gravado"); decodeCatalog também aceita o formato por extenso.
  const data = decodeCatalog(JSON.parse(content)) as unknown as Record<string, unknown>;
  const version = text(data?.version);
  if (!version) throw new Error('Catálogo sem "version"');
  if (!Array.isArray(data.entries)) throw new Error('Catálogo sem "entries"');
  const entries: CatalogEntry[] = [];
  const seen = new Set<string>();
  for (const raw of data.entries) {
    const entry = readEntry(raw);
    if (entry && !seen.has(entry.id)) {
      seen.add(entry.id);
      entries.push(entry);
    }
  }
  if (!entries.length) throw new Error('Catálogo sem entradas válidas');
  return { version, generatedAt: text(data.generatedAt), source: text(data.source) || 'ANVISA/CMED', entries };
}
