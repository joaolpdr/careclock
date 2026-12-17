import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useMemo } from 'react';

import { planAlerts } from '@/data/alert-plan';
import { snoozeDose, takeDose } from '@/data/dose-actions';
import { useActiveMedications, useDoseRecords, useNow, usePrescriptions, useProfiles } from '@/data/hooks';
import { buildMedicationView, latestPrescriptionByMedication } from '@/data/medication-view';
import { planContinueNotice, planReminders, resolvedReminderIds } from '@/data/reminder-plan';
import { addDays, parseLocalDate, toLocalDate } from '@/domain/dates';
import { successBuzz } from '@/lib/haptics';

import { useExactAlarms, useNotificationPermission } from './permission';
import {
  configureNotifications,
  dismissResolvedReminders,
  DoseAction,
  isAlertData,
  isDoseData,
  SNOOZE_FROM_NOTIFICATION_MINUTES,
  syncAlerts,
  syncReminders,
} from './reminders';

// Uma sincronização por vez: duas em paralelo agendariam a mesma dose duas vezes.
let queue: Promise<void> = Promise.resolve();
const handledResponses = new Set<string>();

/**
 * Mantém as notificações agendadas iguais ao banco (RF-13) e trata o toque nas ações (US-16).
 * Fica montado enquanto o app está aberto e o onboarding foi concluído.
 */
export function ReminderSync() {
  const permission = useNotificationPermission();
  const exactAlarms = useExactAlarms();
  const meds = useActiveMedications();
  const profiles = useProfiles();
  const prescriptions = usePrescriptions();
  const now = useNow(60_000);
  const dayKey = toLocalDate(now);
  const [from, to] = useMemo(() => {
    const today = parseLocalDate(dayKey);
    return [addDays(today, -1), addDays(today, 5)];
  }, [dayKey]);
  const logs = useDoseRecords(from, to);

  useEffect(() => {
    configureNotifications().catch((e) => console.warn('Notificações: configuração falhou', e));
  }, []);

  useEffect(() => {
    if (permission !== 'granted') return;
    const now = new Date();
    const plan = planReminders(meds, logs, now);
    const continueAt = planContinueNotice(meds, logs, plan, now);
    const medsById = new Map(meds.map((m) => [m.id, m]));
    const profilesById = new Map(profiles.map((p) => [p.id, p]));
    // Dose registrada (aqui ou chegando pela sincronização) sai do plano: o lembrete agendado é cancelado
    // e o aviso que já estava na central é retirado (A1).
    queue = queue
      .then(() => syncReminders(plan, medsById, profilesById, continueAt))
      .then(() => dismissResolvedReminders((shown) => resolvedReminderIds(shown, meds, logs)))
      .catch((e) => console.warn('Notificações: sincronização falhou', e));
    // `dayKey` refaz a janela de 72 h uma vez por dia mesmo sem mudanças no banco;
    // `exactAlarms` reagenda tudo quando a pessoa libera (ou tira) o horário exato no Android.
  }, [permission, exactAlarms, meds, profiles, logs, dayKey]);

  useEffect(() => {
    if (permission !== 'granted') return;
    const now = new Date();
    const medsById = new Map(meds.map((m) => [m.id, m]));
    const profilesById = new Map(profiles.map((p) => [p.id, p]));
    const latest = latestPrescriptionByMedication(prescriptions);
    const plan = planAlerts(meds.map((m) => buildMedicationView(m, profilesById, latest, now)), now);
    queue = queue
      .then(() => syncAlerts(plan, medsById, profilesById))
      .catch((e) => console.warn('Notificações: sincronização dos alertas falhou', e));
  }, [permission, meds, profiles, prescriptions, dayKey]);

  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!response) return;
    const { request, date } = response.notification;
    const data = request.content.data;
    const key = `${request.identifier}|${response.actionIdentifier}|${date}`;
    if (!(isDoseData(data) || isAlertData(data)) || handledResponses.has(key)) return;
    handledResponses.add(key);
    Notifications.clearLastNotificationResponseAsync().catch(() => {});

    if (isAlertData(data)) {
      router.push({
        pathname: data.reason === 'stock' ? '/remedio/[id]/comprar' : '/remedio/[id]/nova-receita',
        params: { id: String(data.medicationId) },
      });
      return;
    }

    const scheduledAt = new Date(data.scheduledAt);
    const params = { med: String(data.medicationId), at: String(data.scheduledAt) };
    try {
      switch (response.actionIdentifier) {
        case DoseAction.take:
          // Nunca por cima de um registro: se alguém já registrou, a folha mostra quem e quando (A1).
          if (takeDose(data.medicationId, scheduledAt) === 'alreadyRecorded') {
            router.push({ pathname: '/dose', params });
            break;
          }
          successBuzz();
          router.navigate('/');
          break;
        case DoseAction.snooze:
          snoozeDose(data.medicationId, scheduledAt, SNOOZE_FROM_NOTIFICATION_MINUTES);
          break;
        case DoseAction.skip:
          router.push({ pathname: '/dose', params: { ...params, modo: 'pular' } });
          break;
        default:
          router.push({ pathname: '/dose', params });
      }
    } catch (e) {
      // O remédio pode ter sido excluído depois que a notificação foi agendada: a folha explica (B11).
      console.warn('Notificações: não foi possível registrar a dose', e);
      router.push({ pathname: '/dose', params });
    }
  }, [response]);

  return null;
}
