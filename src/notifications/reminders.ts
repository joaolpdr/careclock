import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

import type { PlannedReminder } from '@/data/reminder-plan';
import type { MedicationRow, ProfileRow } from '@/db/schema';
import { formatDose } from '@/lib/format';

export const DOSE_CATEGORY = 'dose';
export const ANDROID_CHANNEL = 'doses';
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

/**
 * Deixa os agendamentos do sistema iguais ao plano: cancela o que saiu, agenda o que entrou
 * e reagenda o que mudou de horário (adiamento). Idempotente.
 */
export async function syncReminders(
  plan: PlannedReminder[],
  medsById: Map<number, MedicationRow>,
  profilesById: Map<number, ProfileRow>,
): Promise<void> {
  if (!(await notificationsGranted())) return;
  await configureNotifications();

  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const existing = new Map(
    scheduled.filter((n) => n.identifier.startsWith('dose-')).map((n) => [n.identifier, Number(n.content.data?.at)]),
  );
  const wanted = new Set(plan.map((r) => r.id));

  await Promise.all(
    [...existing.keys()].filter((id) => !wanted.has(id)).map((id) => Notifications.cancelScheduledNotificationAsync(id)),
  );

  for (const reminder of plan) {
    if (existing.get(reminder.id) === reminder.at.getTime()) continue;
    const med = medsById.get(reminder.medicationId);
    if (!med) continue;
    const data: DoseNotificationData & { at: number } = {
      kind: 'dose',
      medicationId: med.id,
      scheduledAt: reminder.scheduledAt.getTime(),
      at: reminder.at.getTime(),
    };
    await Notifications.scheduleNotificationAsync({
      identifier: reminder.id,
      content: {
        ...reminderContent(med, profilesById.get(med.profileId)),
        data,
        sound: 'default',
        categoryIdentifier: DOSE_CATEGORY,
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: reminder.at, channelId: ANDROID_CHANNEL },
    });
  }
}

/** Tira da central a notificação de uma dose já resolvida. */
export function dismissReminder(id: string) {
  Notifications.dismissNotificationAsync(id).catch(() => {});
}
