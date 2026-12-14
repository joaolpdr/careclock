import {
  OfflineError,
  ServerError,
  SignedOutError,
  type ChangesPage,
  type Operation,
  type OperationResult,
  type RemotePatientSummary,
  type Transport,
} from './types';

export interface HttpTransportOptions {
  baseUrl: string;
  /** Chave pública do projeto: não é segredo e, sozinha, não dá acesso a nada. */
  publishableKey: string;
  /** Token de login atual, ou nulo se a pessoa não entrou. */
  getToken: () => Promise<string | null>;
  fetch?: typeof fetch;
}

const CALL_TIMEOUT_MS = 30_000;
const PHOTO_TIMEOUT_MS = 60_000;
/** Numa resposta lenta não dá para saber em que momento o servidor olhou o relógio. */
const MAX_CLOCK_ROUND_TRIP_MS = 4000;

const CODES = ['not_found', 'forbidden', 'invalid', 'limit', 'principal_must_transfer'];

interface ErrorBody {
  message?: string;
  /** Storage: o status de verdade vem aqui, e o HTTP é sempre 400. */
  statusCode?: string;
  error?: string;
}

export function createHttpTransport({ baseUrl, publishableKey, getToken, fetch: fetchImpl }: HttpTransportOptions): Transport {
  const base = baseUrl.replace(/\/+$/, '');
  let offset: number | null = null;

  function measureClock(response: Response, startedAt: number): void {
    const endedAt = Date.now();
    const served = Date.parse(response.headers.get('date') ?? '');
    if (Number.isNaN(served) || endedAt < startedAt || endedAt - startedAt > MAX_CLOCK_ROUND_TRIP_MS) return;
    // O cabeçalho só tem segundos inteiros: soma a metade que falta, em média.
    offset = served + 500 - (startedAt + endedAt) / 2;
  }

  /**
   * Uma chamada com login. `read` lê o corpo dentro do tempo limite; qualquer falha nele
   * (conexão cortada, página de login de um Wi-Fi público no lugar do JSON) é falta de rede.
   */
  async function call<T>(method: string, path: string, body: BodyInit | undefined, type: string | null, timeout: number, read: (r: Response) => Promise<T>) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLate = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new OfflineError('Tempo esgotado'));
        controller.abort();
      }, timeout);
    });
    const request = async (): Promise<T> => {
      const token = await getToken();
      if (!token) throw new SignedOutError('Sem login');
      const headers: Record<string, string> = { apikey: publishableKey, Authorization: `Bearer ${token}` };
      if (type) headers['Content-Type'] = type;
      const startedAt = Date.now();
      const response = await (fetchImpl ?? fetch)(base + path, { method, headers, body, signal: controller.signal });
      measureClock(response, startedAt);
      if (!response.ok) throw toError(response.status, await response.text());
      return read(response);
    };
    try {
      return await Promise.race([request(), tooLate]);
    } catch (e) {
      if (e instanceof OfflineError || e instanceof SignedOutError || e instanceof ServerError) throw e;
      throw new OfflineError('Sem conexão com o servidor');
    } finally {
      clearTimeout(timer);
    }
  }

  const rpc = <T>(fn: string, args: object): Promise<T> =>
    call('POST', `/rest/v1/rpc/${fn}`, JSON.stringify(args), 'application/json', CALL_TIMEOUT_MS, (r) => r.json() as Promise<T>);

  return {
    myPatients: () => rpc<RemotePatientSummary[]>('my_patients', {}),
    push: (operations: Operation[]) => rpc<OperationResult[]>('push', { p_operations: operations }),
    pull: (patientId, after) => rpc<ChangesPage>('pull_changes', { p_patient: patientId, p_after: after }),

    async uploadPhoto(path, bytes) {
      try {
        await call('POST', `/storage/v1/object/prescriptions/${path}`, bytes as BodyInit, 'image/jpeg', PHOTO_TIMEOUT_MS, (r) => r.json());
      } catch (e) {
        if (!(e instanceof ServerError && e.code === 'duplicate')) throw e;
      }
    },

    downloadPhoto: (path) =>
      call('GET', `/storage/v1/object/authenticated/prescriptions/${path}`, undefined, null, PHOTO_TIMEOUT_MS, async (r) => {
        if (!r.headers.get('content-type')?.startsWith('image/')) throw new OfflineError('A resposta não é uma foto');
        return new Uint8Array(await r.arrayBuffer());
      }),

    clockOffset: () => offset,
  };
}

function toError(httpStatus: number, text: string): Error {
  let body: ErrorBody = {};
  try {
    body = (JSON.parse(text) as ErrorBody | null) ?? {};
  } catch {
    // corpo que não é JSON (ex.: página de erro do provedor)
  }
  const status = Number(body.statusCode) || httpStatus;
  const message = body.message ?? '';
  if (status === 408 || status === 429 || status >= 500) return new OfflineError(`Servidor indisponível (${status})`);
  // O Storage responde 403 tanto para login vencido quanto para falta de permissão; só a mensagem separa os dois.
  const badToken = status === 403 && /jwt|token|signature|claim/i.test(message);
  if (status === 401 || badToken || message === 'not_authenticated') return new SignedOutError('Login vencido');
  if (CODES.includes(message)) return new ServerError(message);
  if (status === 409 && body.error === 'Duplicate') return new ServerError('duplicate');
  // Códigos do próprio contrato sempre que possível; o resto fica identificável sem copiar a mensagem do servidor.
  if (status === 403) return new ServerError('forbidden');
  if (status === 404 && body.statusCode) return new ServerError('not_found');
  return new ServerError(`http_${status}`);
}
