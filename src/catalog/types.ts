import type { DosageUnit, PrescriptionType } from '@/domain/types';

/** Uma apresentação comercial de um medicamento (marca + concentração + forma + embalagem). */
export interface CatalogEntry {
  id: string;
  /** Nome comercial, ex.: "Rivotril". Para genéricos, o nome do princípio ativo. */
  brand: string;
  activeIngredient: string;
  /** Concentração, ex.: "0,5 mg", "2,5 mg/ml". */
  strength: string;
  /** Forma farmacêutica exibida, ex.: "Comprimido", "Gotas". */
  form: string;
  /** Unidade em que a dose é contada. */
  unit: DosageUnit;
  /** Quantidade da embalagem na `unit`, ex.: 30 comprimidos, 20 ml. Nula = a lista não diz (a pessoa digita). */
  packageSize: number | null;
  /** Descrição da embalagem, ex.: "caixa com 30", "frasco de 20 ml". */
  packageLabel: string;
  manufacturer: string;
  generic: boolean;
  prescriptionType: PrescriptionType;
  /** Tarja exibida na confirmação, ex.: "Tarja preta". */
  stripe?: string;
  /** Códigos de barras (EAN-13) da embalagem. */
  barcodes: string[];
  /** 'name_only': só o nome (fitoterápicos, homeopáticos…), sem caixa nem concentração. Ausente = apresentação. */
  kind?: 'presentation' | 'name_only';
}

/** O arquivo do catálogo depois de lido (docs/CATALOGO.md, "Arquivo gerado"). */
export interface CatalogFile {
  version: string;
  generatedAt: string;
  source: string;
  entries: CatalogEntry[];
}

export interface CatalogSearchGroup {
  /** Título do grupo, ex.: "Rivotril · clonazepam" ou "Genéricos com clonazepam". */
  title: string;
  entries: CatalogEntry[];
}
