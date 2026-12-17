import { createClient, isAuthApiError, isAuthRetryableFetchError, type AuthError } from '@supabase/supabase-js';

import { OfflineError } from '@/sync/types';

import type { AuthPort, AuthUser } from './ports';
import type { KeyValueStore } from './session-store';
import { AccountError } from './types';

/** Chave da sessão no armazenamento (só letras, números e pontos: regra do SecureStore). */
export const SESSION_KEY = 'careclock.sessao';
/** Renovação de uma sessão que saiu sem internet: só serve para encerrá-la no servidor depois. */
export const PENDING_SIGN_OUT_KEY = 'careclock.saida';
/** Sair não pode ficar preso esperando a rede. */
const SIGN_OUT_TIMEOUT_MS = 10_000;

export interface SupabaseAuthOptions {
  url: string;
  publishableKey: string;
  storage: KeyValueStore;
  /** Falso no teste de ponta a ponta (Node): sem conexões abertas no fim. */
  realtime?: boolean;
}

interface StoredSession {
  access_token?: string;
  refresh_token?: string;
  user?: { id?: string; email?: string };
}

/**
 * Login por código de e-mail, renovação da sessão e tempo real, com o cliente oficial do Supabase
 * (só JavaScript: funciona no Expo Go). Os dados de saúde NÃO passam por aqui: vão pelo `createHttpTransport`.
 */
export function createSupabaseAuth({ url, publishableKey, storage, realtime = true }: SupabaseAuthOptions): AuthPort {
  const base = url.replace(/\/+$/, '');
  const client = createClient(base, publishableKey, {
    auth: {
      storage,
      storageKey: SESSION_KEY,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });

  async function readStored(): Promise<StoredSession | null> {
    try {
      const raw = await storage.getItem(SESSION_KEY);
      return raw ? (JSON.parse(raw) as StoredSession) : null;
    } catch {
      return null;
    }
  }

  return {
    async sendCode(email) {
      const { error } = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
      if (error) throw toAccountError(error);
    },

    async verifyCode(email, code) {
      const { data, error } = await client.auth.verifyOtp({ email, token: code, type: 'email' });
      if (error) throw toAccountError(error);
      if (!data.user || !data.session) throw new AccountError('unknown', 'Login sem sessão');
      return { id: data.user.id, email: data.user.email ?? email };
    },

    async storedUser(): Promise<AuthUser | null> {
      const user = (await readStored())?.user;
      return user?.id ? { id: user.id, email: user.email ?? '' } : null;
    },

    async getToken() {
      const { data, error } = await client.auth.getSession();
      if (error) {
        // Renovação que esbarrou na rede: a sessão continua guardada, tenta de novo depois.
        if (isAuthRetryableFetchError(error)) throw new OfflineError('Sem rede para renovar o login');
        return null;
      }
      return data.session?.access_token ?? null;
    },

    async recordConsent(version) {
      const { data, error, status } = await client.rpc('record_consent', { p_version: version });
      if (error) throw new AccountError(status === 0 || status >= 500 ? 'offline' : 'unknown', error.code || `http_${status}`);
      if ((data as { status?: string } | null)?.status !== 'ok') throw new AccountError('unknown', 'Aceite recusado');
    },

    async signOut() {
      const stored = await readStored();
      let serverSignedOut = false;
      try {
        // O cliente renova o token vencido antes de pedir o encerramento, e apaga a sessão local mesmo sem rede.
        const { error } = await withTimeout(client.auth.signOut({ scope: 'local' }), SIGN_OUT_TIMEOUT_MS);
        serverSignedOut = !error;
      } catch {
        serverSignedOut = false;
      }
      await storage.removeItem(SESSION_KEY).catch(() => {});
      client.realtime.disconnect();
      if (!stored?.refresh_token) return { serverSignedOut: true }; // não havia sessão para encerrar
      if (!serverSignedOut) {
        // Sem internet: guarda só a renovação, para encerrar a sessão no servidor quando der.
        await storage.setItem(PENDING_SIGN_OUT_KEY, JSON.stringify({ refresh_token: stored.refresh_token })).catch(() => {});
      }
      return { serverSignedOut };
    },

    async finishSignOut() {
      const raw = await storage.getItem(PENDING_SIGN_OUT_KEY).catch(() => null);
      if (!raw) return;
      let refreshToken: string | undefined;
      try {
        refreshToken = (JSON.parse(raw) as { refresh_token?: string }).refresh_token;
      } catch {
        refreshToken = undefined;
      }
      if (refreshToken) {
        // Lança sem rede: fica guardado para a próxima vez.
        const renewed = await withTimeout(
          fetch(`${base}/auth/v1/token?grant_type=refresh_token`, {
            method: 'POST',
            headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: refreshToken }),
          }),
          SIGN_OUT_TIMEOUT_MS,
        );
        if (renewed.status === 429 || renewed.status >= 500) return;
        if (renewed.ok) {
          const { access_token: token } = (await renewed.json()) as { access_token?: string };
          if (token) {
            const out = await withTimeout(
              fetch(`${base}/auth/v1/logout?scope=local`, { method: 'POST', headers: { apikey: publishableKey, Authorization: `Bearer ${token}` } }),
              SIGN_OUT_TIMEOUT_MS,
            );
            if (out.status === 429 || out.status >= 500) return;
          }
        }
        // Outra resposta (renovação recusada): a sessão já não vale no servidor.
      }
      await storage.removeItem(PENDING_SIGN_OUT_KEY);
    },

    listen(patientUid, onChanged) {
      if (!realtime) return () => {};
      const channel = client.channel(`patient:${patientUid}`, { config: { private: true } });
      channel.on('broadcast', { event: 'changed' }, (message: { payload?: { version?: unknown } }) => {
        const version = Number(message.payload?.version);
        if (Number.isFinite(version)) onChanged(version);
      });
      // Canal privado: o servidor confere se a pessoa é membro do paciente pelo token.
      void client.realtime
        .setAuth()
        .then(() => channel.subscribe())
        .catch(() => {});
      return () => void client.removeChannel(channel).catch(() => {});
    },

    setForeground(active) {
      if (active) void client.auth.startAutoRefresh().catch(() => {});
      else void client.auth.stopAutoRefresh().catch(() => {});
    },
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new OfflineError('Tempo esgotado')), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Erro do Supabase → código que a tela traduz. A mensagem técnica nunca vai para a tela. */
export function toAccountError(error: AuthError): AccountError {
  if (isAuthRetryableFetchError(error)) return new AccountError('offline');
  const code = isAuthApiError(error) ? (error.code ?? '') : '';
  if (error.status === 429 || code.includes('rate_limit')) return new AccountError('too_many_attempts');
  // O Supabase usa o mesmo código para código errado e vencido; o serviço separa pela hora do envio.
  if (code === 'otp_expired') return new AccountError('wrong_code');
  if (code === 'email_address_invalid' || code === 'validation_failed') return new AccountError('invalid_email');
  return new AccountError('unknown', code || error.name);
}
