import { createHttpTransport } from '../http-transport';
import { OfflineError, ServerError, SignedOutError } from '../types';
import { op } from './fakes';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function transport(handler: Handler, token: string | null = 'segredo') {
  const fetch = jest.fn((url: unknown, init: unknown) => Promise.resolve(handler(url as string, init as RequestInit)));
  const net = createHttpTransport({ baseUrl: 'https://exemplo.test/', publishableKey: 'publica', getToken: async () => token, fetch: fetch as unknown as typeof globalThis.fetch });
  return { net, fetch };
}

/** Corpo de erro do Storage, como o servidor local responde: HTTP 400, com o status de verdade dentro. */
const storageError = (statusCode: string, error: string, message: string) => json(400, { statusCode, error, message });

describe('createHttpTransport', () => {
  it('chama as funções com o login e os nomes do contrato', async () => {
    const { net, fetch } = transport(() => json(200, []));
    await net.myPatients();
    await net.push([op.rename('x')]);
    await net.pull('p', 7);
    expect(fetch.mock.calls.map(([url, init]) => [url, JSON.parse((init as RequestInit).body as string)])).toEqual([
      ['https://exemplo.test/rest/v1/rpc/my_patients', {}],
      ['https://exemplo.test/rest/v1/rpc/push', { p_operations: [op.rename('x')] }],
      ['https://exemplo.test/rest/v1/rpc/pull_changes', { p_patient: 'p', p_after: 7 }],
    ]);
    expect((fetch.mock.calls[0][1] as RequestInit).headers).toEqual({ apikey: 'publica', Authorization: 'Bearer segredo', 'Content-Type': 'application/json' });
  });

  it('sem token, nem chama o servidor', async () => {
    const { net, fetch } = transport(() => json(200, []), null);
    await expect(net.myPatients()).rejects.toBeInstanceOf(SignedOutError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['408', () => json(408, {})],
    ['429', () => json(429, {})],
    ['500', () => json(500, { message: 'not_found' })],
    ['503 em HTML', () => new Response('<html>', { status: 503 })],
    ['resposta que não é JSON (Wi-Fi com página de login)', () => new Response('<html>', { status: 200 })],
    ['rede fora', () => Promise.reject(new TypeError('Network request failed'))],
    ['5xx do Storage', () => storageError('503', 'SlowDown', 'x')],
  ])('%s → OfflineError', async (_, handler) => {
    await expect(transport(handler).net.myPatients()).rejects.toBeInstanceOf(OfflineError);
  });

  it.each([
    ['401', () => json(401, { code: 'PGRST301', message: 'No suitable key or wrong key type' })],
    ['JWT vencido', () => json(401, { code: 'PGRST303', message: 'JWT expired' })],
    ['not_authenticated', () => json(400, { code: 'P0001', message: 'not_authenticated' })],
    ['Storage com assinatura errada', () => storageError('403', 'Unauthorized', 'signature verification failed')],
    ['Storage com login vencido', () => storageError('403', 'Unauthorized', '"exp" claim timestamp check failed')],
  ])('%s → SignedOutError', async (_, handler) => {
    await expect(transport(handler).net.myPatients()).rejects.toBeInstanceOf(SignedOutError);
  });

  it.each([
    ['not_found', () => json(400, { code: 'P0001', message: 'not_found' })],
    ['invalid', () => json(400, { code: 'P0001', message: 'invalid' })],
    ['forbidden', () => storageError('403', 'Unauthorized', 'new row violates row-level security policy')],
    ['not_found', () => storageError('404', 'not_found', 'Object not found')],
    ['http_413', () => storageError('413', 'Payload too large', 'The object exceeded the maximum allowed size')],
    ['http_404', () => json(404, { code: 'PGRST202', message: 'Could not find the function' })],
  ])('código %s → ServerError', async (code, handler) => {
    const error = await transport(handler).net.myPatients().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServerError);
    expect((error as ServerError).code).toBe(code);
  });

  it('envia a foto; já existente conta como sucesso', async () => {
    const bytes = new Uint8Array([0xff, 0xd8]);
    const { net, fetch } = transport(() => json(200, { Key: 'prescriptions/a/b.jpg' }));
    await net.uploadPhoto('a/b.jpg', bytes);
    expect(fetch.mock.calls[0][0]).toBe('https://exemplo.test/storage/v1/object/prescriptions/a/b.jpg');
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', body: bytes, headers: { 'Content-Type': 'image/jpeg' } });

    await transport(() => storageError('409', 'Duplicate', 'The resource already exists')).net.uploadPhoto('a/b.jpg', bytes);
    await expect(transport(() => storageError('403', 'Unauthorized', 'new row violates row-level security policy')).net.uploadPhoto('a/b.jpg', bytes)).rejects.toThrow('forbidden');
  });

  it('baixa a foto e recusa o que não é imagem', async () => {
    const { net, fetch } = transport(() => new Response(new Uint8Array([1, 2]), { headers: { 'Content-Type': 'image/jpeg' } }));
    expect([...(await net.downloadPhoto('a/b.jpg'))]).toEqual([1, 2]);
    expect(fetch.mock.calls[0][0]).toBe('https://exemplo.test/storage/v1/object/authenticated/prescriptions/a/b.jpg');
    await expect(transport(() => json(200, {})).net.downloadPhoto('a/b.jpg')).rejects.toBeInstanceOf(OfflineError);
  });

  describe('com relógio falso', () => {
    beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-14T12:00:00Z') }));
    afterEach(() => jest.useRealTimers());

    it('desiste de uma chamada que não responde, mesmo que o fetch ignore o cancelamento', async () => {
      const { net } = transport(() => new Promise<Response>(() => {}));
      const result = expect(net.myPatients()).rejects.toBeInstanceOf(OfflineError);
      await jest.advanceTimersByTimeAsync(30_000);
      await result;
    });

    it('o tempo limite vale também para o corpo e para o token', async () => {
      const stuck = { ok: true, status: 200, headers: new Headers(), json: () => new Promise(() => {}) } as unknown as Response;
      const body = expect(transport(() => stuck).net.myPatients()).rejects.toBeInstanceOf(OfflineError);
      const token = expect(createHttpTransport({ baseUrl: '', publishableKey: '', getToken: () => new Promise(() => {}) }).myPatients()).rejects.toBeInstanceOf(OfflineError);
      await jest.advanceTimersByTimeAsync(30_000);
      await Promise.all([body, token]);
    });

    it('mede o desvio do relógio, inclusive em resposta de erro, e ignora respostas lentas', async () => {
      let delay = 1000;
      let date = 'Mon, 14 Dec 2026 12:01:00 GMT';
      const { net } = transport(async () => {
        await new Promise((resolve) => setTimeout(resolve, delay));
        return json(400, { message: 'invalid' }, { Date: date });
      });
      const call = async () => {
        const done = net.myPatients().catch(() => {});
        await jest.advanceTimersByTimeAsync(delay);
        await done;
      };
      expect(net.clockOffset()).toBeNull();
      await call(); // saiu às 12:00:00 e voltou às 12:00:01
      expect(net.clockOffset()).toBe(60_000);
      delay = 10_000;
      date = 'Mon, 14 Dec 2026 15:00:00 GMT';
      await call();
      expect(net.clockOffset()).toBe(60_000);
    });
  });
});
