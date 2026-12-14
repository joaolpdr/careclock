import * as Notifications from 'expo-notifications';

import type { PlannedAlert } from '@/data/alert-plan';
import type { PlannedReminder } from '@/data/reminder-plan';
import type { MedicationRow, ProfileRow } from '@/db/schema';

import { alertContent, isAlertData, isDoseData, syncAlerts, syncReminders } from '../reminders';

jest.mock('expo-notifications', () => ({
  SchedulableTriggerInputTypes: { DATE: 'date' },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  AndroidImportance: { MAX: 7, DEFAULT: 5 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => null),
  setNotificationCategoryAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
  getExactAlarmPermissionsAsync: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  scheduleNotificationAsync: jest.fn(async () => ''),
}));

const api = jest.mocked(Notifications);
const med = { id: 1, profileId: 1, name: 'Losartana', strength: '50 mg', doseAmount: 1, unit: 'comprimido' } as MedicationRow;
const owner = { id: 1, name: 'Ana', isOwner: true } as ProfileRow;
const at = new Date(2026, 11, 12, 8, 0);
const reminder: PlannedReminder = { id: `dose-1-${at.getTime()}`, medicationId: 1, scheduledAt: at, at };

const sync = (plan: PlannedReminder[]) => syncReminders(plan, new Map([[1, med]]), new Map([[1, owner]]));
const setExact = (granted: boolean) => api.getExactAlarmPermissionsAsync.mockResolvedValue({ granted } as never);
const setScheduled = (...items: { identifier: string; data: object }[]) =>
  api.getAllScheduledNotificationsAsync.mockResolvedValue(
    items.map((i) => ({ identifier: i.identifier, content: { data: i.data } })) as never,
  );

beforeEach(() => {
  jest.clearAllMocks();
  setExact(true);
  setScheduled();
});

test('agenda como despertador, para a economia de bateria do Android não adiar', async () => {
  await sync([reminder]);
  expect(api.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  expect(api.scheduleNotificationAsync.mock.calls[0][0]).toMatchObject({
    identifier: reminder.id,
    content: { title: 'Losartana 50 mg', categoryIdentifier: 'dose', data: { at: at.getTime(), exact: true } },
    trigger: { type: 'date', date: at, channelId: 'doses', delivery: 'alarmClock' },
  });
});

test('não mexe no que já está agendado igual', async () => {
  setScheduled({ identifier: reminder.id, data: { at: at.getTime(), exact: true } });
  await sync([reminder]);
  expect(api.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect(api.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
});

test('reagenda quando o alarme exato é liberado depois', async () => {
  setScheduled({ identifier: reminder.id, data: { at: at.getTime(), exact: false } });
  await sync([reminder]);
  expect(api.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
});

test('reagenda a dose adiada e cancela a que saiu do plano', async () => {
  setScheduled(
    { identifier: reminder.id, data: { at: at.getTime(), exact: true } },
    { identifier: 'dose-9-1', data: { at: 1, exact: true } },
  );
  await sync([{ ...reminder, at: new Date(at.getTime() + 600_000) }]);
  expect(api.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  expect(api.cancelScheduledNotificationAsync).toHaveBeenCalledWith('dose-9-1');
});

describe('alertas de receita e estoque', () => {
  const alert: PlannedAlert = { id: 'alert-stock-1', at, reason: 'stock', medicationId: 1, daysLeft: 7 };
  const syncA = (plan: PlannedAlert[]) => syncAlerts(plan, new Map([[1, med]]), new Map([[1, owner]]));
  const scheduledAs = (title: string, body: string) =>
    api.getAllScheduledNotificationsAsync.mockResolvedValue([
      { identifier: alert.id, content: { title, body, data: { at: at.getTime() } } },
      { identifier: reminder.id, content: { data: { at: at.getTime(), exact: true } } },
    ] as never);

  test('agenda no canal próprio, sem despertador e sem os botões de dose', async () => {
    await syncA([alert]);
    const request = api.scheduleNotificationAsync.mock.calls[0][0];
    expect(request).toMatchObject({ identifier: 'alert-stock-1', trigger: { type: 'date', date: at, channelId: 'alerts' } });
    expect(request.trigger).not.toHaveProperty('delivery');
    expect(request.content).not.toHaveProperty('categoryIdentifier');
    expect(isAlertData(request.content.data)).toBe(true);
    expect(isDoseData(request.content.data)).toBe(false);
  });

  test('cancela só os alertas que saíram, nunca as doses; e vice-versa', async () => {
    scheduledAs('x', 'y');
    await syncA([]);
    expect(api.cancelScheduledNotificationAsync.mock.calls).toEqual([['alert-stock-1']]);
    api.cancelScheduledNotificationAsync.mockClear();
    await sync([]);
    expect(api.cancelScheduledNotificationAsync.mock.calls).toEqual([[reminder.id]]);
  });

  test('só reagenda se o dia ou o texto mudou', async () => {
    const { title, body } = alertContent(alert, med, owner);
    scheduledAs(title, body);
    await syncA([alert]);
    expect(api.scheduleNotificationAsync).not.toHaveBeenCalled();
    await syncA([{ ...alert, daysLeft: 3 }]);
    expect(api.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  });
});
