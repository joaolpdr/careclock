import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Cada celular tem o próprio relógio, adiantado ou atrasado. O desvio acompanha a execução (inclusive a assíncrona),
 * então dois celulares podem sincronizar ao mesmo tempo sem um ver a hora do outro.
 */
const skew = new AsyncLocalStorage<number>();
const RealDate = Date;
const now = () => RealDate.now() + (skew.getStore() ?? 0);

globalThis.Date = new Proxy(RealDate, {
  construct: (target, args: [], newTarget) => Reflect.construct(target, args.length ? args : [now()], newTarget) as object,
  get: (target, key, receiver) => (key === 'now' ? now : Reflect.get(target, key, receiver)),
});

export const withSkew = <T>(ms: number, run: () => T): T => skew.run(ms, run);
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
