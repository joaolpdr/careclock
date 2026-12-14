import { OfflineError, type Operation, type Transport } from '../types';

export type Method = 'myPatients' | 'push' | 'pull' | 'uploadPhoto' | 'downloadPhoto';

export type Fault =
  /** A rede cai antes de o pedido sair: o servidor não vê nada. */
  | 'before'
  /** O servidor processa, mas a resposta (ou a página) se perde. */
  | 'after'
  /** O pedido chega duas vezes; o app recebe a segunda resposta. */
  | 'twice'
  /** Algo acontece enquanto o pedido ainda não saiu. */
  | { onSend: () => unknown }
  /** Algo acontece depois que o servidor respondeu e antes de o app receber a resposta. */
  | { onReply: () => unknown };

interface Planned {
  method: Method;
  fault: Fault;
  /** Quantas chamadas deste método passam ilesas antes desta falha. */
  skip: number;
}

/** O transporte de verdade, com as quedas que o teste pedir. */
export class FaultyTransport implements Transport {
  private planned: Planned[] = [];
  /** Sorteio de falhas do teste aleatório. */
  random: ((method: Method) => Fault | null) | null = null;
  readonly sent: Operation[] = [];
  readonly calls: Method[] = [];

  constructor(private readonly inner: Transport) {}

  /** Programa uma falha para a próxima chamada do método (ou para depois de `skip` chamadas). */
  plan(method: Method, fault: Fault, skip = 0): void {
    this.planned.push({ method, fault, skip });
  }

  heal(): void {
    this.planned = [];
    this.random = null;
  }

  /** Falhas programadas que ninguém chegou a usar: um cenário que as deixa sobrar não testou o que diz. */
  get unused(): number {
    return this.planned.length;
  }

  private next(method: Method): Fault | null {
    const i = this.planned.findIndex((p) => p.method === method);
    if (i < 0) return this.random?.(method) ?? null;
    if (this.planned[i].skip-- > 0) return null;
    return this.planned.splice(i, 1)[0].fault;
  }

  private async run<T>(method: Method, call: () => Promise<T>): Promise<T> {
    this.calls.push(method);
    const fault = this.next(method);
    if (fault === 'before') throw new OfflineError('queda simulada antes do envio');
    if (fault && typeof fault === 'object' && 'onSend' in fault) await fault.onSend();
    let result = await call();
    if (fault === 'after') throw new OfflineError('queda simulada depois do servidor');
    if (fault === 'twice') result = await call();
    if (fault && typeof fault === 'object' && 'onReply' in fault) await fault.onReply();
    return result;
  }

  myPatients = () => this.run('myPatients', () => this.inner.myPatients());
  push = (operations: Operation[]) => {
    this.sent.push(...(JSON.parse(JSON.stringify(operations)) as Operation[]));
    return this.run('push', () => this.inner.push(operations));
  };
  pull = (patientId: string, after: number) => this.run('pull', () => this.inner.pull(patientId, after));
  uploadPhoto = (path: string, bytes: Uint8Array) => this.run('uploadPhoto', () => this.inner.uploadPhoto(path, bytes));
  downloadPhoto = (path: string) => this.run('downloadPhoto', () => this.inner.downloadPhoto(path));
  clockOffset = () => this.inner.clockOffset();
}
