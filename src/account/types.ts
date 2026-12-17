/** Contrato em docs/CONTA.md. As telas só usam o que está aqui e em `index.ts`. */

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error' | 'signed_out';

export interface SyncStatus {
  state: SyncState;
  /** Operações na fila de envio. */
  pending: number;
  lastSyncedAt: number | null;
}

export type LoginPlan =
  | { kind: 'download'; accountPatients: number }
  | { kind: 'upload'; needsConsent: boolean; localProfiles: number; localMedications: number; accountPatients: number }
  | { kind: 'replace'; previousEmail: string | null; localProfiles: number; localMedications: number; accountPatients: number };

export type AccountState =
  | { status: 'unavailable' }
  | { status: 'signed_out' }
  | { status: 'confirming'; email: string; plan: LoginPlan }
  | { status: 'signed_in'; email: string; sync: SyncStatus };

export type AccountErrorCode =
  | 'invalid_email'
  | 'wrong_code'
  | 'expired_code'
  | 'too_many_attempts'
  | 'offline'
  | 'consent_required'
  /** Ao sair: entrou alteração nova na fila depois da conferência. A tela confere de novo. */
  | 'unsent_changed'
  | 'unknown';

export class AccountError extends Error {
  constructor(readonly code: AccountErrorCode, message?: string) {
    super(message ?? code);
  }
}

/** O que `prepareSignOut` conferiu. `offline`: sem internet agora (a sessão no servidor só é encerrada depois). */
export interface SignOutCheck {
  unsent: number;
  offline: boolean;
}

/** Como foi a saída. `cleaned` falso: fotos ou lembretes ficaram e serão apagados ao abrir o app. */
export interface SignOutResult {
  cleaned: boolean;
  serverSignedOut: boolean;
}

/** Versão do texto de aceite enviada ao servidor. Mudou o texto, muda a versão. */
export const CONSENT_VERSION = 'conta-2026-12';
