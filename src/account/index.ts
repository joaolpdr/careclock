/** Conta e sincronização para as telas. Contrato em docs/CONTA.md; a lógica fica em `service.ts`. */
import { addDatabaseChangeListener } from 'expo-sqlite';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { db } from '@/db/client';
import { createHttpTransport } from '@/sync/http-transport';
import { photoFiles } from '@/sync/photo-files';

import { accountConfig } from './config';
import { deviceCleanup } from './device';
import { secureSessionStore } from './secure-session';
import { createAccountService, type AccountService } from './service';
import { createSupabaseAuth } from './supabase-auth';
import { AccountError, type AccountState, type LoginPlan, type SignOutCheck, type SignOutResult } from './types';

export * from './types';
/** Chave em `app_settings`: limpeza de uma saída anterior ainda pendente (a tela de boas-vindas avisa). */
export { CLEANUP_KEY } from './local-data';

let service: AccountService | null | undefined;

/** Um serviço só, criado no primeiro uso. Nulo sem `.env.local`. */
function getService(): AccountService | null {
  if (service !== undefined) return service;
  if (!accountConfig) return (service = null);
  const { url, publishableKey } = accountConfig;
  const auth = createSupabaseAuth({ url, publishableKey, storage: secureSessionStore });
  const transport = createHttpTransport({ baseUrl: url, publishableKey, getToken: () => auth.getToken() });
  service = createAccountService({
    db,
    auth,
    transport,
    photos: photoFiles,
    device: deviceCleanup,
    timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  return service;
}

function required(): AccountService {
  const current = getService();
  if (!current) throw new AccountError('unknown', 'Conta indisponível neste app');
  return current;
}

const UNAVAILABLE: AccountState = { status: 'unavailable' };
const noSubscription = () => () => {};
const unavailable = () => UNAVAILABLE;

export function useAccount(): AccountState {
  const current = getService();
  return useSyncExternalStore(current ? current.subscribe : noSubscription, current ? current.getState : unavailable);
}

export const sendCode = (email: string): Promise<void> => required().sendCode(email);
export const verifyCode = (email: string, code: string): Promise<LoginPlan> => required().verifyCode(email, code);
/** `consent` obrigatório se `plan.needsConsent`. Também registra o aceite quando vem verdadeiro em outro plano. */
export const confirmLogin = (options: { consent: boolean }): Promise<void> => required().confirmLogin(options);
export const cancelLogin = (): Promise<void> => required().cancelLogin();
export const syncNow = (): void => getService()?.syncNow();
export const prepareSignOut = (): Promise<SignOutCheck> => required().prepareSignOut();
/** Depois de `prepareSignOut`: recusa com `unsent_changed` se entrou alteração nova na fila desde a conferência. */
export const signOut = (): Promise<SignOutResult> => required().signOut();

/**
 * Liga o sincronizador e seus gatilhos. Montado uma vez em `src/app/_layout.tsx`, depois do banco aberto.
 * Gatilhos: abrir o app e voltar ao primeiro plano; gravação local na fila (com espera de 2 s); aviso em tempo real;
 * a cada 5 min; e as novas tentativas sem rede (ver `service.ts`).
 */
export function AccountRunner(): ReactNode {
  useEffect(() => {
    const current = getService();
    if (!current) return;
    current.start().catch(() => console.warn('Conta: não foi possível ler a sessão guardada'));
    const appState = AppState.addEventListener('change', (next) => current.setForeground(next === 'active'));
    // Precisa do banco aberto com `enableChangeListener` (src/db/client.ts).
    const changes = addDatabaseChangeListener((event) => current.localChange(event.tableName, event.rowId));
    return () => {
      appState.remove();
      changes.remove();
      current.dispose();
    };
  }, []);
  return null;
}
