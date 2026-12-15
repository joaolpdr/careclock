import { createClient, isAuthApiError, isAuthRetryableFetchError, type AuthError } from '@supabase/supabase-js';

import { OfflineError } from '@/sync/types';

import type { AuthPort, AuthUser } from './ports';
import type { KeyValueStore } from './session-store';
import { AccountError } from './types';

/** Chave da sessão no armazenamento (só letras, números e pontos: regra do SecureStore). */
export const SESSION_KEY = 'careclock.sessao';

export interface SupabaseAuthOptions {
  url: string;
  publishableKey: string;
  storage: KeyValueStore;
  /** Falso no teste de ponta a ponta (Node): sem conexões abertas no fim. */
  realtime?: boolean;
}

interface StoredSession {
  access_token?: string;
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
      const token = (await readStored())?.access_token;
      // Sem esperar resposta: o servidor só invalida a renovação desta sessão.
      if (token) {
        fetch(`${base}/auth/v1/logout?scope=local`, {
          method: 'POST',
          headers: { apikey: publishableKey, Authorization: `Bearer ${token}` },
        }).catch(() => {});
      }
      await storage.removeItem(SESSION_KEY);
      // Sem sessão guardada, o cliente só limpa o que tem na memória e para a renovação e o tempo real.
      await client.auth.signOut({ scope: 'local' }).catch(() => {});
      client.realtime.disconnect();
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
