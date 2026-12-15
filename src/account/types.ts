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
  | 'unknown';

export class AccountError extends Error {
  constructor(readonly code: AccountErrorCode, message?: string) {
    super(message ?? code);
  }
}

/** Versão do texto de aceite enviada ao servidor. Mudou o texto, muda a versão. */
export const CONSENT_VERSION = 'conta-2026-12';
