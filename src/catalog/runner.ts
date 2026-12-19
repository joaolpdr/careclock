import * as Crypto from 'expo-crypto';
import { useEffect, useSyncExternalStore } from 'react';

import { db } from '@/db/client';

import { embeddedVersion, readEmbeddedCatalog } from './embedded';
import { parseCatalogFile } from './file';
import { compareVersions } from './normalize';
import { createCatalogStore } from './store';
import { checkForCatalogUpdate } from './updater';

export const catalogStore = createCatalogStore(db);

const listeners = new Set<() => void>();
let running: Promise<void> | null = null;
let busy = false;

const notify = () => listeners.forEach((l) => l());
const log = (message: string) => console.warn(`[catálogo] ${message}`);

async function run() {
  // Fora do caminho da primeira tela: quem chama está num efeito, e aqui ainda se espera a próxima volta.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await catalogStore.cleanup();

  const embedded = embeddedVersion();
  if (embedded && compareVersions(embedded, catalogStore.currentVersion()) > 0) {
    try {
      const started = Date.now();
      const file = parseCatalogFile(await readEmbeddedCatalog());
      if (await catalogStore.importCatalog(file)) {
        notify();
        if (__DEV__) console.info(`[catálogo] ${file.entries.length} entradas de ${file.version} em ${Date.now() - started} ms`);
      }
    } catch (error) {
      log(`importação do arquivo do app falhou: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const result = await checkForCatalogUpdate({
    store: catalogStore,
    serverUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    fetch: (url) => fetch(url),
    sha256: (text) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text),
    log,
  });
  if (result === 'updated') notify();
}

/**
 * Prepara o catálogo: importa o arquivo do app se ele é mais novo que o banco e confere o servidor (1×/dia).
 * Pode ser chamado de vários lugares: roda uma vez por vez, e de novo só se o banco ficou sem catálogo
 * (ex.: os dados do aparelho foram apagados ao sair da conta).
 */
export function startCatalog(): Promise<void> {
  if (running && (busy || catalogStore.currentVersion())) return running;
  busy = true;
  running = run()
    .catch((error) => log(error instanceof Error ? error.message : String(error)))
    .finally(() => {
      busy = false;
    });
  return running;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Versão do catálogo em uso; muda quando uma importação termina. Também garante que o catálogo foi preparado. */
export function useCatalogVersion(): string | null {
  useEffect(() => {
    startCatalog();
  }, []);
  return useSyncExternalStore(subscribe, catalogStore.currentVersion, catalogStore.currentVersion);
}

/** Para montar uma vez na raiz do app (src/app/_layout.tsx), dentro do DatabaseGate. */
export function CatalogRunner() {
  useEffect(() => {
    startCatalog();
  }, []);
  return null;
}
