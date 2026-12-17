import { AccountError, type AccountErrorCode, type SyncStatus } from '@/account';
import { formatTime } from '@/lib/format';

/** Textos da conta (docs/CONTA.md). A mensagem técnica do erro nunca aparece na tela. */

const ERROR_TEXT: Record<AccountErrorCode, string> = {
  invalid_email: 'Confira o e-mail: parece que falta alguma parte.',
  wrong_code: 'Esse código não confere. Confira o último e-mail que enviamos e tente de novo.',
  expired_code: 'Esse código venceu. Peça um novo logo abaixo.',
  too_many_attempts: 'Foram muitas tentativas. Espere alguns minutos e tente de novo.',
  offline: 'Sem internet agora. Confira a conexão e tente de novo.',
  consent_required: 'Para enviar os dados, marque a autorização acima.',
  unsent_changed: 'Uma alteração nova entrou enquanto você decidia. Confira de novo antes de sair.',
  unknown: 'Algo deu errado. Tente de novo daqui a pouco.',
};

export function accountErrorText(error: unknown): string {
  return ERROR_TEXT[error instanceof AccountError ? error.code : 'unknown'];
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const people = (n: number) => plural(n, 'pessoa', 'pessoas');
export const medications = (n: number) => plural(n, 'remédio', 'remédios');
export const changes = (n: number) => plural(n, 'alteração', 'alterações');

/** Situação do envio, em palavras do dia a dia. */
export function syncStatusText(sync: SyncStatus): { text: string; tone: 'brand' | 'textSecondary' | 'warn' | 'danger' } {
  switch (sync.state) {
    case 'signed_out':
      // Em Ajustes, o título da linha já diz "Entre de novo": aqui vai o efeito, sem repetir.
      return { text: 'Os envios estão parados', tone: 'danger' };
    case 'syncing':
      return { text: 'Enviando…', tone: 'textSecondary' };
    case 'offline':
      return sync.pending > 0
        ? { text: `${changes(sync.pending)} esperando internet`, tone: 'warn' }
        : { text: 'Sem internet agora', tone: 'warn' };
    case 'error':
      return {
        text: sync.pending > 0 ? `${changes(sync.pending)} ainda não ${sync.pending === 1 ? 'enviada' : 'enviadas'}` : 'Não deu para conferir agora',
        tone: 'warn',
      };
    default:
      if (sync.pending > 0) return { text: `${changes(sync.pending)} para enviar`, tone: 'textSecondary' };
      return {
        text: sync.lastSyncedAt ? `Tudo enviado · às ${formatTime(new Date(sync.lastSyncedAt))}` : 'Tudo enviado',
        tone: 'brand',
      };
  }
}
