import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import type { AlertReason, PlannedAlert } from '@/data/alert-plan';
import { CONTINUE_NOTICE_ID, type PlannedReminder, type ShownReminder } from '@/data/reminder-plan';
import type { MedicationRow, ProfileRow } from '@/db/schema';
import { formatDose } from '@/lib/format';

export const DOSE_CATEGORY = 'dose';
export const ANDROID_CHANNEL = 'doses';
export const ANDROID_ALERT_CHANNEL = 'alerts';
export const DoseAction = { take: 'take', snooze: 'snooze', skip: 'skip' } as const;
export const SNOOZE_FROM_NOTIFICATION_MINUTES = 10;

export interface DoseNotificationData {
  kind: 'dose';
  medicationId: number;
  scheduledAt: number;
  [key: string]: unknown;
}

export function isDoseData(data: unknown): data is DoseNotificationData {
  const d = data as Partial<DoseNotificationData> | null;
  return !!d && d.kind === 'dose' && typeof d.medicationId === 'number' && typeof d.scheduledAt === 'number';
}

export interface AlertNotificationData {
  kind: 'alert';
  reason: AlertReason;
  medicationId: number;
  [key: string]: unknown;
}

const ALERT_REASONS: readonly unknown[] = ['renewal', 'expired', 'stock'] satisfies AlertReason[];

export function isAlertData(data: unknown): data is AlertNotificationData {
  const d = data as Partial<AlertNotificationData> | null;
  return !!d && d.kind === 'alert' && typeof d.medicationId === 'number' && ALERT_REASONS.includes(d.reason);
}

let configured: Promise<void> | null = null;

/**
 * Configuração única: como mostrar com o app aberto, canal do Android e as ações da notificação (US-16).
 * As ações abrem o app: no iOS, só assim o registro é garantido com o app fechado
 * (a resposta em segundo plano não é entregue de forma confiável — ver docs do expo-notifications).
 */
export function configureNotifications(): Promise<void> {
  configured ??= (async () => {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
    });
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, {
        name: 'Lembretes de dose',
        importance: AndroidImportance.MAX,
        sound: 'default',
        vibrationPattern: [0, 300, 200, 300],
      });
      // Canal à parte: dá para silenciar receita e estoque sem perder a hora das doses.
      await Notifications.setNotificationChannelAsync(ANDROID_ALERT_CHANNEL, {
        name: 'Receitas e estoque',
        importance: AndroidImportance.DEFAULT,
        sound: 'default',
      });
    }
    await Notifications.setNotificationCategoryAsync(DOSE_CATEGORY, [
      { identifier: DoseAction.take, buttonTitle: 'Tomei', options: { opensAppToForeground: true } },
      {
        identifier: DoseAction.snooze,
        buttonTitle: `Lembrar em ${SNOOZE_FROM_NOTIFICATION_MINUTES} min`,
        options: { opensAppToForeground: true },
      },
      { identifier: DoseAction.skip, buttonTitle: 'Pular esta dose', options: { opensAppToForeground: true, isDestructive: true } },
    ]);
  })().catch((error) => {
    configured = null;
    throw error;
  });
  return configured;
}

/** Texto da notificação (US-15): de quem é, qual remédio e quanto. */
export function reminderContent(med: MedicationRow, profile: ProfileRow | undefined) {
  const name = [med.name, med.strength].filter(Boolean).join(' ');
  const amount = formatDose(med.doseAmount, med.unit);
  return profile && !profile.isOwner
    ? { title: `${profile.name} · ${name}`, body: `${amount} · toque para registrar` }
    : { title: name, body: `${amount} · hora da sua dose` };
}

export async function notificationsGranted(): Promise<boolean> {
  const status = await Notifications.getPermissionsAsync();
  return status.granted || status.ios?.status === IosAuthorizationStatus.PROVISIONAL;
}

/** Android 12+: permissão de alarme com horário exato. No iOS a resposta é sempre "concedida". */
export async function exactAlarmsGranted(): Promise<boolean> {
  return (await Notifications.getExactAlarmPermissionsAsync()).granted;
}

/** Resultado da última sincronização dos lembretes de dose (B12). Fica só na memória, como a tela precisa. */
export interface ReminderHealth {
  /** Lembretes que o sistema recusou na última vez. */
  failed: number;
  /** Lembretes que tentamos agendar ou reagendar na última vez. */
  attempted: number;
  checkedAt: Date | null;
}

let health: ReminderHealth = { failed: 0, attempted: 0, checkedAt: null };
const healthListeners = new Set<() => void>();

function setHealth(next: ReminderHealth) {
  health = next;
  healthListeners.forEach((listener) => listener());
}

export function getReminderHealth(): ReminderHealth {
  return health;
}

function subscribeHealth(listener: () => void) {
  healthListeners.add(listener);
  return () => {
    healthListeners.delete(listener);
  };
}

/** Para a Hoje ou os Ajustes mostrarem "N lembretes não foram agendados". */
export function useReminderHealth(): ReminderHealth {
  return useSyncExternalStore(subscribeHealth, getReminderHealth, getReminderHealth);
}

/** Texto do aviso final (A4): sem nome de remédio, porque pode aparecer na tela bloqueada dias depois. */
export const CONTINUE_NOTICE_CONTENT = {
  title: 'CareClock',
  body: 'Abra o CareClock para continuar recebendo os lembretes',
} as const;

type ScheduledContent = { title?: string | null; body?: string | null; data?: Record<string, unknown> | null };

/**
 * Deixa os agendamentos do sistema iguais ao plano: cancela o que saiu, agenda o que entrou
 * e reagenda o que mudou de horário (adiamento), de precisão (alarme exato liberado) ou de texto
 * (nome, quantidade, perfil). Idempotente. Cada lembrete tem o próprio tratamento de erro:
 * um recusado não impede os outros, e o total de falhas fica em `useReminderHealth`.
 *
 * `continueAt`: quando tocar o aviso "abra o app" (ver `planContinueNotice`); `null` cancela.
 */
export async function syncReminders(
  plan: PlannedReminder[],
  medsById: Map<number, MedicationRow>,
  profilesById: Map<number, ProfileRow>,
  continueAt: Date | null = null,
): Promise<ReminderHealth> {
  if (!(await notificationsGranted())) return health;
  await configureNotifications();

  const exact = await exactAlarmsGranted();
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const existing = new Map<string, ScheduledContent>(
    scheduled
      .filter((n) => n.identifier.startsWith('dose-') || n.identifier === CONTINUE_NOTICE_ID)
      .map((n) => [n.identifier, n.content as ScheduledContent]),
  );
  const wanted = new Set(plan.map((r) => r.id));
  if (continueAt) wanted.add(CONTINUE_NOTICE_ID);

  let failed = 0;
  let attempted = 0;
  const attempt = async (what: string, run: () => Promise<unknown>) => {
    attempted++;
    try {
      await run();
    } catch (e) {
      failed++;
      console.warn(`Notificações: não foi possível agendar ${what}`, e);
    }
  };

  // Cancelar que falha não conta como lembrete perdido, mas também não pode parar o resto.
  await Promise.allSettled(
    [...existing.keys()].filter((id) => !wanted.has(id)).map((id) => Notifications.cancelScheduledNotificationAsync(id)),
  );

  for (const reminder of plan) {
    const med = medsById.get(reminder.medicationId);
    if (!med) continue;
    const content = reminderContent(med, profilesById.get(med.profileId));
    const current = existing.get(reminder.id);
    if (
      current &&
      Number(current.data?.at) === reminder.at.getTime() &&
      current.data?.exact === exact &&
      current.title === content.title &&
      current.body === content.body
    )
      continue;
    const data: DoseNotificationData & { at: number; exact: boolean } = {
      kind: 'dose',
      medicationId: med.id,
      scheduledAt: reminder.scheduledAt.getTime(),
      at: reminder.at.getTime(),
      exact,
    };
    await attempt(reminder.id, () =>
      Notifications.scheduleNotificationAsync({
        identifier: reminder.id,
        content: { ...content, data, sound: 'default', categoryIdentifier: DOSE_CATEGORY },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: reminder.at,
          channelId: ANDROID_CHANNEL,
          // Android: despertador de verdade, que a economia de bateria não adia. Sem a permissão, vira "bestEffort".
          delivery: 'alarmClock',
        },
      }),
    );
  }

  if (continueAt && Number(existing.get(CONTINUE_NOTICE_ID)?.data?.at) !== continueAt.getTime()) {
    await attempt('o aviso para abrir o app', () =>
      Notifications.scheduleNotificationAsync({
        identifier: CONTINUE_NOTICE_ID,
        content: { ...CONTINUE_NOTICE_CONTENT, data: { kind: 'continue', at: continueAt.getTime() }, sound: 'default' },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: continueAt, channelId: ANDROID_CHANNEL },
      }),
    );
  }

  // Um lembrete que falhou não fica agendado e é tentado de novo na próxima rodada: o número sempre vale para agora.
  const result = { failed, attempted, checkedAt: new Date() };
  setHealth(result);
  return result;
}

/**
 * Tira da central os avisos de doses que ganharam registro por qualquer caminho (A1),
 * inclusive pela sincronização com outro celular. O lembrete agendado sai em `syncReminders`,
 * porque a dose registrada deixa de estar no plano.
 */
export async function dismissResolvedReminders(isResolved: (shown: ShownReminder[]) => string[]): Promise<void> {
  const presented = await Notifications.getPresentedNotificationsAsync();
  const shown: ShownReminder[] = presented.flatMap((n) => {
    const data = n.request.content.data;
    return isDoseData(data)
      ? [{ identifier: n.request.identifier, medicationId: data.medicationId, scheduledAt: new Date(data.scheduledAt) }]
      : [];
  });
  await Promise.allSettled(isResolved(shown).map((id) => Notifications.dismissNotificationAsync(id)));
}

/** Texto do alerta (RF-20, RF-21): o que aconteceu e o que fazer. */
export function alertContent(alert: Pick<PlannedAlert, 'reason' | 'daysLeft'>, med: MedicationRow, profile: ProfileRow | undefined) {
  const name = [med.name, med.strength].filter(Boolean).join(' ');
  const title = profile && !profile.isOwner ? `${profile.name} · ${name}` : name;
  const when = alert.daysLeft <= 0 ? 'hoje' : alert.daysLeft === 1 ? 'amanhã' : `em ${alert.daysLeft} dias`;
  switch (alert.reason) {
    case 'renewal':
      return { title, body: `A receita vence ${when}. Hora de pedir uma nova.` };
    case 'expired':
      return { title, body: 'A receita venceu hoje. Toque para registrar a nova.' };
    case 'stock':
      return { title, body: `O estoque acaba ${when}. Toque quando comprar mais.` };
  }
}

/**
 * O mesmo que `syncReminders`, para os avisos de receita e de estoque. Só mexe nos ids `alert-`.
 * Não são despertador: o Android pode juntar com outros avisos para poupar bateria.
 */
export async function syncAlerts(
  plan: PlannedAlert[],
  medsById: Map<number, MedicationRow>,
  profilesById: Map<number, ProfileRow>,
): Promise<void> {
  if (!(await notificationsGranted())) return;
  await configureNotifications();

  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const existing = new Map(scheduled.filter((n) => n.identifier.startsWith('alert-')).map((n) => [n.identifier, n.content]));
  const wanted = new Set(plan.map((a) => a.id));

  await Promise.all(
    [...existing.keys()].filter((id) => !wanted.has(id)).map((id) => Notifications.cancelScheduledNotificationAsync(id)),
  );

  for (const alert of plan) {
    const med = medsById.get(alert.medicationId);
    if (!med) continue;
    const content = alertContent(alert, med, profilesById.get(med.profileId));
    const current = existing.get(alert.id);
    if (current && Number(current.data?.at) === alert.at.getTime() && current.title === content.title && current.body === content.body) continue;
    const data: AlertNotificationData & { at: number } = {
      kind: 'alert',
      reason: alert.reason,
      medicationId: med.id,
      at: alert.at.getTime(),
    };
    await Notifications.scheduleNotificationAsync({
      identifier: alert.id,
      content: { ...content, data, sound: 'default' },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: alert.at,
        channelId: ANDROID_ALERT_CHANNEL,
      },
    });
  }
}

/** Tira da central a notificação de uma dose já resolvida. */
export function dismissReminder(id: string) {
  Notifications.dismissNotificationAsync(id).catch(() => {});
}
