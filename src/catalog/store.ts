import { and, asc, eq, like, ne, sql } from 'drizzle-orm';

import { appSettings, catalogBarcodes, catalogEntries, type CatalogEntryRow } from '@/db/schema';
import type { AppDatabase } from '@/db/types';

import { cleanBarcode, compareVersions, normalizeText, queryWords, strengthOrder } from './normalize';
import { groupResults } from './search';
import type { CatalogEntry, CatalogFile, CatalogSearchGroup } from './types';

/** Chaves do catálogo em `app_settings`. Só esta parte do app lê e grava. */
export const CatalogKeys = {
  /** Versão em uso. Só muda quando a importação termina inteira. */
  version: 'catalog_version',
  source: 'catalog_source',
  /** Última vez (ms) que o app conferiu o servidor. */
  checkedAt: 'catalog_checked_at',
  /** Último erro da atualização pelo servidor ("<ISO> <mensagem>"), para diagnóstico. */
  lastError: 'catalog_last_error',
} as const;

type CatalogKey = (typeof CatalogKeys)[keyof typeof CatalogKeys];

export const MIN_QUERY_LENGTH = 2;
/** Linhas lidas por busca: bastam para as primeiras marcas e genéricos sem pesar na digitação. */
const MAX_HITS = 150;
const MAX_GENERICS = 40;
/** Linhas por lote na importação: cada lote é uma transação curta, com uma pausa depois. */
const BATCH_SIZE = 400;
const DELETE_BATCH = 2000;

export interface ImportOptions {
  /** Devolve a vez para a tela entre os lotes. */
  pause?: () => Promise<void>;
  batchSize?: number;
}

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Literal SQL. No SQLite, dentro de aspas simples só a própria aspa precisa ser dobrada. */
function literal(value: string | number | boolean | null): string {
  if (value === null) return 'NULL';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  return `'${value.replace(/\0/g, '').replace(/'/g, "''")}'`;
}

const ENTRY_COLUMNS =
  'version, id, brand, active_ingredient, strength, form, unit, package_size, package_label, manufacturer, generic, ' +
  'prescription_type, stripe, barcodes, kind, search_text, ingredient_key, strength_order';

/**
 * Uma linha de `catalog_entries`, na ordem de ENTRY_COLUMNS. O texto do INSERT é montado aqui, e não pelo Drizzle:
 * com 400 linhas por lote, o montador do Drizzle sozinho gastava ~60 ms por lote (medido nos testes).
 */
function entryValues(version: string, e: CatalogEntry): string {
  return `(${[
    version,
    e.id,
    e.brand,
    e.activeIngredient,
    e.strength,
    e.form,
    e.unit,
    e.packageSize,
    e.packageLabel,
    e.manufacturer,
    e.generic,
    e.prescriptionType,
    e.stripe ?? null,
    JSON.stringify(e.barcodes),
    e.kind ?? 'presentation',
    normalizeText(`${e.brand} ${e.activeIngredient} ${e.strength}`),
    normalizeText(e.activeIngredient),
    strengthOrder(e.strength),
  ]
    .map(literal)
    .join(', ')})`;
}

function toEntry(row: CatalogEntryRow): CatalogEntry {
  return {
    id: row.id,
    brand: row.brand,
    activeIngredient: row.activeIngredient,
    strength: row.strength,
    form: row.form,
    unit: row.unit,
    packageSize: row.packageSize,
    packageLabel: row.packageLabel,
    manufacturer: row.manufacturer,
    generic: row.generic,
    prescriptionType: row.prescriptionType,
    ...(row.stripe ? { stripe: row.stripe } : {}),
    barcodes: row.barcodes,
    kind: row.kind,
  };
}

/** Catálogo guardado no SQLite: busca, código de barras e importação de uma versão nova. */
export function createCatalogStore(db: AppDatabase) {
  const getSetting = (key: CatalogKey) => db.select().from(appSettings).where(eq(appSettings.key, key)).get()?.value;
  const setSetting = (key: CatalogKey, value: string, tx: AppDatabase = db) =>
    tx
      .insert(appSettings)
      .values({ key, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } })
      .run();
  const removeSetting = (key: CatalogKey) => db.delete(appSettings).where(eq(appSettings.key, key)).run();

  const currentVersion = () => getSetting(CatalogKeys.version) ?? null;

  const byId = (id: string): CatalogEntry | undefined => {
    const version = currentVersion();
    if (!version || !id) return undefined;
    const row = db
      .select()
      .from(catalogEntries)
      .where(and(eq(catalogEntries.version, version), eq(catalogEntries.id, id)))
      .get();
    return row ? toEntry(row) : undefined;
  };

  const genericsOf = (version: string, ingredientKey: string): CatalogEntry[] =>
    db
      .select()
      .from(catalogEntries)
      .where(
        and(
          eq(catalogEntries.version, version),
          eq(catalogEntries.ingredientKey, ingredientKey),
          eq(catalogEntries.generic, true),
        ),
      )
      .orderBy(asc(catalogEntries.strengthOrder), asc(catalogEntries.strength), asc(catalogEntries.packageSize))
      .limit(MAX_GENERICS)
      .all()
      .map(toEntry);

  /** Apaga, em lotes, as linhas de versões que não são `keep` (sobras de importação interrompida ou versão antiga). */
  async function removeOtherVersions(keep: string | null, pause: () => Promise<void>) {
    for (const [table, name] of [
      [catalogEntries, 'catalog_entries'],
      [catalogBarcodes, 'catalog_barcodes'],
    ] as const) {
      const filter = keep ? ne(table.version, keep) : sql`1 = 1`;
      while (db.select({ one: sql<number>`1` }).from(table).where(filter).limit(1).get()) {
        db.run(sql`delete from ${sql.raw(name)} where rowid in (select rowid from ${sql.raw(name)} where ${filter} limit ${DELETE_BATCH})`);
        await pause();
      }
    }
  }

  return {
    currentVersion,
    /** Versão e fonte em uso, ou null antes da primeira importação. */
    info(): { version: string; source: string } | null {
      const version = currentVersion();
      return version ? { version, source: getSetting(CatalogKeys.source) ?? 'ANVISA/CMED' } : null;
    },

    byId,

    byBarcode(code: string): CatalogEntry | undefined {
      const version = currentVersion();
      const target = cleanBarcode(code);
      if (!version || !target) return undefined;
      const hit = db
        .select({ entryId: catalogBarcodes.entryId })
        .from(catalogBarcodes)
        .where(and(eq(catalogBarcodes.code, target), eq(catalogBarcodes.version, version)))
        .orderBy(asc(catalogBarcodes.entryId))
        .get();
      return hit ? byId(hit.entryId) : undefined;
    },

    /**
     * Busca por nome comercial ou princípio ativo (US-05), sem acento e sem caixa, palavras em qualquer ordem.
     * Ordem: nome que começa com o termo, depois princípio ativo que começa com o termo, depois o resto.
     */
    search(rawQuery: string): CatalogSearchGroup[] {
      const version = currentVersion();
      const words = queryWords(rawQuery);
      if (!version || words.join(' ').length < MIN_QUERY_LENGTH) return [];
      const prefix = words.join(' ');
      const rows = db
        .select()
        .from(catalogEntries)
        .where(and(eq(catalogEntries.version, version), ...words.map((w) => like(catalogEntries.searchText, `%${w}%`))))
        .orderBy(
          sql`case when ${catalogEntries.searchText} like ${`${prefix}%`} then 0 when ${catalogEntries.ingredientKey} like ${`${prefix}%`} then 1 else 2 end`,
          asc(catalogEntries.generic),
          asc(catalogEntries.brand),
          asc(catalogEntries.strengthOrder),
          asc(catalogEntries.strength),
          asc(catalogEntries.packageSize),
        )
        .limit(MAX_HITS)
        .all();
      return groupResults(rows.map(toEntry), (ingredient) => genericsOf(version, normalizeText(ingredient)));
    },

    /**
     * Importa uma versão: as linhas entram em lotes (transações curtas, com pausa entre elas) marcadas com a versão
     * nova, que a busca ainda não enxerga; no fim, uma transação troca a versão em uso. Interrompida no meio, a versão
     * antiga continua valendo e as sobras são apagadas na próxima vez.
     */
    async importCatalog(file: CatalogFile, options: ImportOptions = {}): Promise<boolean> {
      const pause = options.pause ?? yieldToUi;
      const size = options.batchSize ?? BATCH_SIZE;
      const { version } = file;
      if (compareVersions(version, currentVersion()) <= 0) return false;

      await removeOtherVersions(currentVersion(), pause);
      for (let i = 0; i < file.entries.length; i += size) {
        const chunk = file.entries.slice(i, i + size);
        const codes = new Set<string>();
        for (const e of chunk)
          for (const b of e.barcodes) {
            const code = cleanBarcode(b);
            if (code) codes.add(`(${literal(code)}, ${literal(version)}, ${literal(e.id)})`);
          }
        db.transaction((tx) => {
          tx.run(sql.raw(`insert into catalog_entries (${ENTRY_COLUMNS}) values ${chunk.map((e) => entryValues(version, e)).join(', ')}`));
          if (codes.size) tx.run(sql.raw(`insert into catalog_barcodes (code, version, entry_id) values ${[...codes].join(', ')}`));
        });
        await pause();
      }

      const previous = currentVersion();
      db.transaction((tx) => {
        setSetting(CatalogKeys.version, version, tx as unknown as AppDatabase);
        setSetting(CatalogKeys.source, file.source, tx as unknown as AppDatabase);
      });
      if (previous) await removeOtherVersions(version, pause);
      return true;
    },

    /** Apaga sobras de importação interrompida. Chamado antes de importar. */
    cleanup: (pause: () => Promise<void> = yieldToUi) => removeOtherVersions(currentVersion(), pause),

    getSetting,
    setSetting: (key: CatalogKey, value: string) => setSetting(key, value),
    removeSetting,

    /** Quantas apresentações a versão em uso tem (para diagnóstico e testes). */
    count(): number {
      const version = currentVersion();
      if (!version) return 0;
      return db.select({ n: sql<number>`count(*)` }).from(catalogEntries).where(eq(catalogEntries.version, version)).get()?.n ?? 0;
    },
  };
}

export type CatalogStore = ReturnType<typeof createCatalogStore>;
