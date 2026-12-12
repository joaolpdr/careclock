import * as Notifications from 'expo-notifications';
import { IosAuthorizationStatus } from 'expo-notifications';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { configureNotifications } from './reminders';

/**
 * Estado da permissão de notificações, compartilhado pelo app inteiro.
 * - undetermined: ainda não perguntamos (pedimos depois do 1º remédio salvo — T8).
 * - denied: recusada; só dá para ligar nos ajustes do celular (T25).
 */
export type PermissionStatus = 'unknown' | 'undetermined' | 'granted' | 'denied';

let current: PermissionStatus = 'unknown';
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
    // Volta dos ajustes do celular (ou do alerta do sistema): confere de novo.
    AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshPermission();
    });
  }
  return () => {
    listeners.delete(listener);
  };
}

export function useNotificationPermission(): PermissionStatus {
  return useSyncExternalStore(subscribe, () => current, () => current);
}
