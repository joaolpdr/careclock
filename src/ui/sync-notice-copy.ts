import type { SyncEventRow } from '@/db/schema';
import { toLocalDate } from '@/domain/dates';
import { formatDayMonth, formatTime } from '@/lib/format';
import type { Operation, SyncNoticeKind } from '@/sync/types';

/** Igual ao de `account-copy.ts`, sem importar a conta (este arquivo é puro, para os testes). */
const changes = (n: number) => `${n} ${n === 1 ? 'alteração' : 'alterações'}`;

/** Texto de um aviso da sincronização (tela Atenção). Nada técnico: códigos do servidor nunca aparecem. */
export interface SyncNoticeCopy {
  tone: 'danger' | 'warn' | 'textSecondary';
  title: string;
  text: string;
}

export interface SyncNoticeNames {
  /** Nome do remédio pelo `uid`. */
  medication(uid: string): string | undefined;
  /** Nome da pessoa (paciente) pelo `uid`. */
  patient(uid: string): string | undefined;
}

const when = (iso: unknown): string | null => {
  if (typeof iso !== 'string') return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${formatDayMonth(toLocalDate(date))}, às ${formatTime(date)}`;
};

const doseLabel = (status: unknown) => (status === 'SKIPPED' ? 'pulada' : 'tomada');

/** "Losartana, dose de 12/12, às 08:00" — o que dá para dizer sobre a dose da operação. */
function doseOf(operation: Operation | undefined, names: SyncNoticeNames): string {
  if (operation?.fn !== 'record_dose') return 'uma dose';
  const med = names.medication(operation.args.p_medication) ?? 'Um remédio';
  const at = when(operation.args.p_scheduled_at);
  return at ? `${med}, dose de ${at}` : med;
}

/** O que a operação recusada fazia, em palavras do dia a dia. */
function whatWasRejected(operation: Operation | undefined, names: SyncNoticeNames): string {
  const med = (uid: string) => names.medication(uid) ?? 'um remédio';
  switch (operation?.fn) {
    case 'record_dose':
      return `o registro de ${doseOf(operation, names)} (${doseLabel(operation.args.p_status)})`;
    case 'undo_dose':
      return 'o desfazer de uma dose';
    case 'save_medication':
      return `a alteração de ${med(operation.args.p_id)}`;
    case 'delete_medication':
      return `a exclusão de ${med(operation.args.p_id)}`;
    case 'add_prescription':
      return `a receita de ${med(operation.args.p_medication)}`;
    case 'add_stock_movement':
      return `a contagem do estoque de ${med(operation.args.p_medication)}`;
    case 'update_patient':
      return 'a alteração dos dados da pessoa';
    case 'resolve_conflict':
      return 'a decisão sobre uma dose registrada duas vezes';
    default:
      return 'uma alteração';
  }
}

export function syncNoticeCopy(event: Pick<SyncEventRow, 'kind' | 'patientUid' | 'payload'>, names: SyncNoticeNames): SyncNoticeCopy {
  const payload = event.payload as Record<string, unknown>;
  const operation = payload.operation as Operation | undefined;
  const person = names.patient(event.patientUid) ?? (typeof payload.name === 'string' ? payload.name : 'Uma pessoa');
  const kind = event.kind as SyncNoticeKind;

  switch (kind) {
    case 'already_recorded': {
      const result = (payload.result ?? {}) as Record<string, unknown>;
      const who = typeof result.recorded_by_name === 'string' && result.recorded_by_name.trim() ? result.recorded_by_name.trim() : 'Outra pessoa';
      const at = when(result.taken_at) ?? when(result.recorded_at);
      return {
        tone: 'danger',
        title: 'Esta dose já tinha sido registrada',
        text:
          `${doseOf(operation, names)}: ${who} já tinha registrado como ${doseLabel(result.record_status)}${at ? ` (${at})` : ''}. ` +
          'O seu registro não foi salvo. Se você também deu a dose, ela pode ter sido dada duas vezes: ' +
          `avise ${who === 'Outra pessoa' ? 'quem cuida junto' : who} e, na dúvida, fale com o médico ou farmacêutico.`,
      };
    }
    case 'conflict':
      return {
        tone: 'danger',
        title: 'Dois registros para a mesma dose',
        text:
          `${doseOf(operation, names)}: o seu registro e o de outra pessoa ficaram guardados, e o estoque contou uma vez só. ` +
          'Confira com quem cuida junto se a dose foi dada duas vezes. Em breve dá para decidir aqui qual vale.',
      };
    case 'access_lost': {
      const unsent = Number(payload.unsent) || 0;
      return {
        tone: 'warn',
        title: `Você não acompanha mais ${person}`,
        text:
          `Quem cuida de ${person} tirou seu acesso, ou a pessoa foi excluída. Os dados saíram deste celular.` +
          (unsent > 0 ? ` ${changes(unsent)} ${unsent === 1 ? 'não chegou' : 'não chegaram'} a ser ${unsent === 1 ? 'enviada' : 'enviadas'}.` : ''),
      };
    }
    case 'photo_not_sent': {
      const med = typeof payload.medication === 'string' ? names.medication(payload.medication) : undefined;
      return {
        tone: 'warn',
        title: 'A foto de uma receita não foi enviada',
        text: `${med ? `Receita de ${med}: ` : ''}a receita está na conta, mas a foto ficou só neste celular. Nos outros celulares ela aparece sem a foto.`,
      };
    }
    case 'not_started':
      if (payload.reason === 'self_exists') {
        return {
          tone: 'warn',
          title: `${person} ficou só neste celular`,
          text: `A conta já tem outra pessoa marcada como você. Para não ficar duplicado, ${person} não foi enviada para a conta.`,
        };
      }
      return {
        tone: 'warn',
        title: `${person} ainda não foi para a conta`,
        text:
          (typeof payload.detail === 'string' && payload.detail ? `Corrija antes: ${payload.detail}. ` : 'Algum dado não pôde ser enviado. ') +
          'O app tenta de novo sozinho.',
      };
    case 'rejected':
    default:
      if (operation?.fn === 'create_patient') {
        const name = operation.args.p_data?.name ?? person;
        return {
          tone: 'warn',
          title: `${name} não foi para a conta`,
          text:
            (payload.error === 'consent_required'
              ? 'Falta a sua autorização para guardar os dados na conta. '
              : 'O servidor não aceitou. ') +
            `${name} continua só neste celular. Dispense este aviso para tentar de novo.`,
        };
      }
      return {
        tone: 'danger',
        title: 'Uma alteração não foi aceita',
        text: `${person}: ${whatWasRejected(operation, names)} não valeu na conta e não aparece nos outros celulares. Confira e faça de novo, se precisar.`,
      };
  }
}
