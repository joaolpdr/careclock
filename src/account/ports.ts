/** Portas da conta: o app usa as de verdade (Supabase, SecureStore, notificações); os testes usam falsos. */

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthPort {
  /** Pede o código de 6 dígitos. Lança `AccountError`. */
  sendCode(email: string): Promise<void>;
  /** Confere o código e guarda a sessão. Lança `AccountError`. */
  verifyCode(email: string, code: string): Promise<AuthUser>;
  /** Dono da sessão guardada, sem usar a rede. Nulo = não há sessão. */
  storedUser(): Promise<AuthUser | null>;
  /** Token atual (renovado se preciso). Nulo = sem login. Lança `OfflineError` se a renovação esbarrou na rede. */
  getToken(): Promise<string | null>;
  /** `record_consent`. Lança `AccountError` (`offline`, `unknown`). */
  recordConsent(version: string): Promise<void>;
  /**
   * Apaga a sessão deste celular na hora e encerra a sessão no servidor (renovando o token antes, se vencido).
   * `serverSignedOut` falso: sem internet. A renovação fica guardada e `finishSignOut` tenta de novo depois.
   */
  signOut(): Promise<{ serverSignedOut: boolean }>;
  /** Encerra no servidor uma sessão de uma saída anterior sem internet. Nada a fazer: resolve na hora. */
  finishSignOut(): Promise<void>;
  /** Escuta o aviso `changed` do canal privado `patient:<id>`. Devolve a função que para de escutar. */
  listen(patientUid: string, onChanged: (version: number) => void): () => void;
  /** App em primeiro plano ou não: a renovação automática da sessão só roda com ele aberto. */
  setForeground(active: boolean): void;
}

/** O que sair (e o plano `replace`) apaga fora do banco. */
export interface DeviceCleanup {
  cancelReminders(): Promise<void>;
  /** Apaga as fotos de receitas, menos as de `inUse` (caminhos relativos). Lista vazia: apaga todas. */
  deletePhotos(inUse: string[]): Promise<void>;
}
