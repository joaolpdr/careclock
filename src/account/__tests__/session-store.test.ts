import { chunkedStore, memoryStore } from '../session-store';

describe('sessão em pedaços (limite de ~2 KB do chaveiro)', () => {
  it('guarda, lê e apaga um valor grande sem deixar pedaços para trás', async () => {
    const base = memoryStore();
    const store = chunkedStore(base, 100);
    const big = 'x'.repeat(450);
    await store.setItem('s', big);
    expect([...base.data.values()].every((v) => v.length <= 100)).toBe(true);
    expect(await store.getItem('s')).toBe(big);

    await store.setItem('s', 'curto');
    expect(await store.getItem('s')).toBe('curto');
    expect([...base.data.keys()].sort()).toEqual(['s.0', 's.n']);

    await store.removeItem('s');
    expect(base.data.size).toBe(0);
    expect(await store.getItem('s')).toBeNull();
  });

  it('pedaço faltando = sem sessão, nunca uma sessão quebrada', async () => {
    const base = memoryStore();
    const store = chunkedStore(base, 10);
    await store.setItem('s', 'a'.repeat(35));
    base.data.delete('s.2');
    expect(await store.getItem('s')).toBeNull();
  });
});
