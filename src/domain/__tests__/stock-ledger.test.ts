import { foldStock, nextClock, type StockMovement } from '../stock-ledger';

const m = (clock: number, kind: StockMovement['kind'], amount: number, uid = `u${clock}`): StockMovement => ({ clock, kind, amount, uid });

describe('estoque por movimentos', () => {
  it('dois cuidadores ao mesmo tempo: nenhuma mudança se perde, em qualquer ordem de chegada', () => {
    const movements = [m(1, 'COUNT', 10), m(2, 'PURCHASE', 30, 'a'), m(2, 'DOSE', -1, 'b')];
    expect(foldStock(movements)).toEqual({ quantity: 39, known: true });
    expect(foldStock([...movements].reverse())).toEqual({ quantity: 39, known: true });
  });

  it('a contagem vale sobre o que veio antes dela', () => {
    expect(foldStock([m(1, 'COUNT', 10), m(2, 'DOSE', -3), m(3, 'COUNT', 5), m(4, 'DOSE', -1)]).quantity).toBe(4);
  });

  it('não fica negativo, não acumula erro de fração e é desconhecido sem contagem', () => {
    expect(foldStock([m(1, 'COUNT', 1), m(2, 'DOSE', -2), m(3, 'PURCHASE', 10)]).quantity).toBe(10);
    expect(foldStock([m(1, 'COUNT', 0.3), m(2, 'DOSE', -0.1), m(3, 'DOSE', -0.1)]).quantity).toBe(0.1);
    expect(foldStock([m(1, 'DOSE', -1)])).toEqual({ quantity: 0, known: false });
    expect(foldStock([m(1, 'DOSE', -1), m(2, 'PURCHASE', 5)])).toEqual({ quantity: 5, known: true });
  });

  it('a ordem cresce mesmo se o relógio do aparelho voltar', () => {
    expect(nextClock(null, 100)).toBe(100);
    expect(nextClock(500, 100)).toBe(501);
  });
});
