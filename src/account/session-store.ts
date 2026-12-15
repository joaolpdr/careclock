/**
 * Onde a sessão fica guardada. O Supabase pede um "storage" com getItem/setItem/removeItem.
 *
 * No celular: o chaveiro (expo-secure-store), só neste aparelho e depois do primeiro desbloqueio, então não vai para o backup.
 * Alguns iOS antigos recusam valores acima de ~2 KB, e a sessão (dois tokens e os dados do usuário) passa disso:
 * o valor é guardado em pedaços, com a quantidade numa chave à parte.
 */

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** Bem abaixo dos 2048 bytes: o valor guardado é UTF-8 e o JSON da sessão é quase todo ASCII. */
export const CHUNK_SIZE = 1800;

/** Embrulha um armazenamento simples para aceitar valores grandes. As chaves só usam letras, números, `.`, `-` e `_`. */
export function chunkedStore(base: KeyValueStore, chunkSize = CHUNK_SIZE): KeyValueStore {
  const countKey = (key: string) => `${key}.n`;
  const partKey = (key: string, i: number) => `${key}.${i}`;

  async function removeParts(key: string, from: number, to: number): Promise<void> {
    for (let i = from; i < to; i++) await base.removeItem(partKey(key, i));
  }

  return {
    async getItem(key) {
      const count = Number(await base.getItem(countKey(key)));
      if (!Number.isInteger(count) || count <= 0) return null;
      const parts: string[] = [];
      for (let i = 0; i < count; i++) {
        const part = await base.getItem(partKey(key, i));
        if (part === null) return null; // gravação interrompida: melhor sem sessão do que com uma quebrada
        parts.push(part);
      }
      return parts.join('');
    },

    async setItem(key, value) {
      const before = Number(await base.getItem(countKey(key))) || 0;
      const parts: string[] = [];
      for (let i = 0; i < value.length; i += chunkSize) parts.push(value.slice(i, i + chunkSize));
      if (parts.length === 0) parts.push('');
      // A contagem some antes e volta depois: uma leitura no meio vê "sem sessão", nunca metade de uma.
      await base.removeItem(countKey(key));
      for (let i = 0; i < parts.length; i++) await base.setItem(partKey(key, i), parts[i]);
      await base.setItem(countKey(key), String(parts.length));
      await removeParts(key, parts.length, before);
    },

    async removeItem(key) {
      const before = Number(await base.getItem(countKey(key))) || 0;
      await base.removeItem(countKey(key));
      await removeParts(key, 0, before);
    },
  };
}

/** Para testes e para o teste de ponta a ponta (Node). */
export function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => void data.set(key, value),
    removeItem: async (key) => void data.delete(key),
  };
}
