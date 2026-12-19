import { parseCatalogFile } from './file';
import { compareVersions } from './normalize';
import { CatalogKeys, type CatalogStore, type ImportOptions } from './store';

/** No máximo uma conferência por dia. */
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type UpdateResult = 'no-server' | 'too-soon' | 'offline' | 'up-to-date' | 'updated' | 'failed';

export interface UpdateDeps {
  store: CatalogStore;
  /** `EXPO_PUBLIC_SUPABASE_URL`. Sem ele, não há onde conferir. */
  serverUrl: string | null | undefined;
  fetch: (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'text'>>;
  /** SHA-256 do texto em UTF-8, em hexadecimal minúsculo. */
  sha256: (text: string) => Promise<string>;
  now?: () => number;
  importOptions?: ImportOptions;
  log?: (message: string) => void;
}

interface Latest {
  version: string;
  url: string;
  sha256: string;
}

function readLatest(text: string, base: string): Latest {
  const data = JSON.parse(text) as Record<string, unknown>;
  const { version, url, sha256 } = data ?? {};
  if (typeof version !== 'string' || !version) throw new Error('latest.json sem "version"');
  if (typeof url !== 'string' || !url) throw new Error('latest.json sem "url"');
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)) throw new Error('latest.json com "sha256" inválido');
  return { version, url: /^https?:\/\//.test(url) ? url : `${base}/${url.replace(/^\/+/, '')}`, sha256: sha256.toLowerCase() };
}

export const latestUrl = (serverUrl: string) =>
  `${serverUrl.replace(/\/+$/, '')}/storage/v1/object/public/catalog/latest.json`;

/**
 * Confere se o servidor tem uma lista mais nova (docs/CATALOGO.md, "Atualização sem nova versão").
 * Nunca incomoda a pessoa: sem internet, tenta na próxima abertura; qualquer outro erro fica registrado em
 * `catalog_last_error` e a próxima tentativa é no dia seguinte.
 */
export async function checkForCatalogUpdate(deps: UpdateDeps): Promise<UpdateResult> {
  const { store, serverUrl } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((m: string) => console.warn(m));
  if (!serverUrl) return 'no-server';

  const last = Number(store.getSetting(CatalogKeys.checkedAt));
  if (Number.isFinite(last) && last > 0 && now() - last < CHECK_INTERVAL_MS) return 'too-soon';

  const indexUrl = latestUrl(serverUrl);
  let response: Awaited<ReturnType<UpdateDeps['fetch']>>;
  try {
    response = await deps.fetch(indexUrl);
  } catch {
    // Sem internet (ou servidor fora do ar): não conta como tentativa do dia.
    return 'offline';
  }

  store.setSetting(CatalogKeys.checkedAt, String(now()));
  try {
    if (!response.ok) throw new Error(`latest.json respondeu ${response.status}`);
    const latest = readLatest(await response.text(), indexUrl.slice(0, indexUrl.lastIndexOf('/')));
    if (compareVersions(latest.version, store.currentVersion()) <= 0) {
      store.removeSetting(CatalogKeys.lastError);
      return 'up-to-date';
    }

    const download = await deps.fetch(latest.url);
    if (!download.ok) throw new Error(`o catálogo ${latest.version} respondeu ${download.status}`);
    const content = await download.text();
    const hash = (await deps.sha256(content)).toLowerCase();
    if (hash !== latest.sha256) throw new Error(`o catálogo ${latest.version} veio diferente do publicado (sha256)`);
    const file = parseCatalogFile(content);
    if (file.version !== latest.version) throw new Error(`latest.json diz ${latest.version}, o arquivo diz ${file.version}`);

    await store.importCatalog(file, deps.importOptions);
    store.removeSetting(CatalogKeys.lastError);
    return 'updated';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    store.setSetting(CatalogKeys.lastError, `${new Date(now()).toISOString()} ${message}`);
    log(`[catálogo] atualização falhou: ${message}`);
    return 'failed';
  }
}
