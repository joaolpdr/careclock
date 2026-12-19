import { createHash } from 'node:crypto';

import { createTestDatabase } from '@/db/__tests__/test-db';

import { CatalogKeys, createCatalogStore } from '../store';
import { CHECK_INTERVAL_MS, checkForCatalogUpdate, latestUrl, type UpdateDeps } from '../updater';
import { fixture, fixtureText, noPause } from './helpers';

const SERVER = 'https://exemplo.supabase.co';
const sha256 = async (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

const newer = () => {
  const data = JSON.parse(fixtureText());
  data.version = '2027-01';
  data.entries = data.entries.filter((e: { brand: string }) => e.brand !== 'Advil');
  return JSON.stringify(data);
};

/** Servidor falso: responde pelo endereço; `null` = sem internet. */
function fakeServer(routes: Record<string, { status?: number; body: string } | null>) {
  const calls: string[] = [];
  const fetch: UpdateDeps['fetch'] = async (url) => {
    calls.push(url);
    const route = routes[url];
    if (route === null || route === undefined) throw new TypeError('Network request failed');
    const status = route.status ?? 200;
    return { ok: status >= 200 && status < 300, status, text: async () => route.body };
  };
  return { fetch, calls };
}

async function setup() {
  const store = createCatalogStore(await createTestDatabase());
  await store.importCatalog(fixture(), { pause: noPause });
  return store;
}

async function published(body: string, overrides: Record<string, unknown> = {}) {
  const fileUrl = `${SERVER}/storage/v1/object/public/catalog/2027-01.json`;
  const latest = { version: '2027-01', url: fileUrl, sha256: await sha256(body), size: body.length, generatedAt: '2027-01-05T00:00:00Z', ...overrides };
  return { [latestUrl(SERVER)]: { body: JSON.stringify(latest) }, [fileUrl]: { body } };
}

const T0 = Date.UTC(2027, 0, 10, 12);

describe('atualização pelo servidor', () => {
  it('baixa a versão nova, confere o sha256 e troca', async () => {
    const store = await setup();
    const server = fakeServer(await published(newer()));
    const result = await checkForCatalogUpdate({ store, serverUrl: SERVER, fetch: server.fetch, sha256, now: () => T0, importOptions: { pause: noPause } });
    expect(result).toBe('updated');
    expect(server.calls[0]).toBe('https://exemplo.supabase.co/storage/v1/object/public/catalog/latest.json');
    expect(store.currentVersion()).toBe('2027-01');
    expect(store.byBarcode('030573014408')).toBeUndefined();
    expect(store.getSetting(CatalogKeys.lastError)).toBeUndefined();
  });

  it('confere no máximo 1×/dia', async () => {
    const store = await setup();
    const server = fakeServer(await published(newer(), { version: '2026-12' }));
    const deps = { store, serverUrl: SERVER, fetch: server.fetch, sha256, log: () => {} };
    expect(await checkForCatalogUpdate({ ...deps, now: () => T0 })).toBe('up-to-date');
    expect(await checkForCatalogUpdate({ ...deps, now: () => T0 + CHECK_INTERVAL_MS - 1 })).toBe('too-soon');
    expect(server.calls).toHaveLength(1);
    expect(await checkForCatalogUpdate({ ...deps, now: () => T0 + CHECK_INTERVAL_MS })).toBe('up-to-date');
  });

  it('sem internet: nada muda e tenta de novo na próxima abertura (não conta como o dia)', async () => {
    const store = await setup();
    const server = fakeServer({});
    const deps = { store, serverUrl: SERVER, fetch: server.fetch, sha256, now: () => T0 };
    expect(await checkForCatalogUpdate(deps)).toBe('offline');
    expect(await checkForCatalogUpdate(deps)).toBe('offline');
    expect(server.calls).toHaveLength(2);
    expect(store.currentVersion()).toBe('2026-12');
    expect(store.getSetting(CatalogKeys.checkedAt)).toBeUndefined();
  });

  it('sha256 diferente: não importa, registra o erro e só tenta no dia seguinte', async () => {
    const store = await setup();
    const routes = await published(newer(), { sha256: 'a'.repeat(64) });
    const server = fakeServer(routes);
    const log = jest.fn();
    const deps = { store, serverUrl: SERVER, fetch: server.fetch, sha256, log, importOptions: { pause: noPause } };
    expect(await checkForCatalogUpdate({ ...deps, now: () => T0 })).toBe('failed');
    expect(store.currentVersion()).toBe('2026-12');
    expect(store.getSetting(CatalogKeys.lastError)).toMatch(/sha256/);
    expect(log).toHaveBeenCalledTimes(1);
    expect(await checkForCatalogUpdate({ ...deps, now: () => T0 + 1000 })).toBe('too-soon');
  });

  it('erros do servidor e arquivos estranhos ficam registrados, sem trocar a lista', async () => {
    const body = newer();
    const cases: Record<string, { status?: number; body: string } | null>[] = [
      { [latestUrl(SERVER)]: { status: 500, body: 'erro' } },
      { [latestUrl(SERVER)]: { body: 'não é json' } },
      { [latestUrl(SERVER)]: { body: JSON.stringify({ version: '2027-01' }) } },
      { ...(await published(body)), [`${SERVER}/storage/v1/object/public/catalog/2027-01.json`]: { status: 404, body: '' } },
      await published(body.replace('"2027-01"', '"2027-02"')), // o arquivo diz outra versão
    ];
    for (const routes of cases) {
      const store = await setup();
      const result = await checkForCatalogUpdate({ store, serverUrl: SERVER, fetch: fakeServer(routes).fetch, sha256, now: () => T0, log: () => {} });
      expect(result).toBe('failed');
      expect(store.currentVersion()).toBe('2026-12');
      expect(store.getSetting(CatalogKeys.lastError)).toBeTruthy();
    }
  });

  it('sem servidor configurado, não faz nada', async () => {
    const store = await setup();
    const server = fakeServer({});
    expect(await checkForCatalogUpdate({ store, serverUrl: undefined, fetch: server.fetch, sha256 })).toBe('no-server');
    expect(server.calls).toHaveLength(0);
  });
});
