import * as Notifications from 'expo-notifications';
import { IosAuthorizationStatus } from 'expo-notifications';
import { useSyncExternalStore } from 'react';
import { AppState, Linking } from 'react-native';

import { configureNotifications, exactAlarmsGranted } from './reminders';

/**
 * Estado da permissão de notificações, compartilhado pelo app inteiro.
 * - undetermined: ainda não perguntamos (pedimos depois do 1º remédio salvo — T8).
 * - denied: recusada; só dá para ligar nos ajustes do celular (T25).
 */
export type PermissionStatus = 'unknown' | 'undetermined' | 'granted' | 'denied';

let current: PermissionStatus = 'unknown';
// Alarme com horário exato (Android 12+). Começa em true para não piscar o aviso antes da checagem.
let exactAlarms = true;
const listeners = new Set<() => void>();
let watching = false;

function toStatus(p: Notifications.NotificationPermissionsStatus): PermissionStatus {
  if (p.granted || p.ios?.status === IosAuthorizationStatus.PROVISIONAL) return 'granted';
  return p.status === 'undetermined' && p.canAskAgain ? 'undetermined' : 'denied';
}

function set(next: PermissionStatus) {
  if (next === current) return;
  current = next;
  listeners.forEach((l) => l());
}

function setExactAlarms(next: boolean) {
  if (next === exactAlarms) return;
  exactAlarms = next;
  listeners.forEach((l) => l());
}

function refreshExactAlarms(): Promise<void> {
  return exactAlarmsGranted().then(setExactAlarms, () => {});
}

/** Abre a tela do Android onde a pessoa libera o horário exato; confere de novo na volta. */
export async function requestExactAlarms(): Promise<void> {
  try {
    const p = await Notifications.requestExactAlarmPermissionsAsync();
    setExactAlarms(p.granted);
  } catch {
    // O app instalado não declara a permissão (ex.: Expo Go): sobra a tela geral de ajustes.
    await Linking.openSettings();
  }
}

export function refreshPermission(): Promise<PermissionStatus> {
  return Notifications.getPermissionsAsync()
    .then((p) => {
      set(toStatus(p));
      return current;
    })
    .catch(() => current);
}

export async function requestPermission(): Promise<boolean> {
  // No Android 13+, o pedido só aparece depois que existe um canal.
  await configureNotifications().catch(() => {});
  const p = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
  set(toStatus(p));
  return current === 'granted';
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!watching) {
    watching = true;
    refreshPermission();
    refreshExactAlarms();
    // Volta dos ajustes do celular (ou do alerta do sistema): confere de novo.
    AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      refreshPermission();
      refreshExactAlarms();
    });
  }
  return () => {
    listeners.delete(listener);
  };
}

export function useNotificationPermission(): PermissionStatus {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

/** Se os lembretes podem tocar no horário exato. Sempre true no iOS. */
export function useExactAlarms(): boolean {
  return useSyncExternalStore(subscribe, () => exactAlarms, () => exactAlarms);
}
