import * as Notifications from 'expo-notifications';

import type { PlannedAlert } from '@/data/alert-plan';
import type { PlannedReminder } from '@/data/reminder-plan';
import type { MedicationRow, ProfileRow } from '@/db/schema';

import {
  alertContent,
  CONTINUE_NOTICE_CONTENT,
  dismissResolvedReminders,
  getReminderHealth,
  isAlertData,
  isDoseData,
  reminderContent,
  syncAlerts,
  syncReminders,
} from '../reminders';
import { CONTINUE_NOTICE_ID } from '@/data/reminder-plan';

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
  getPresentedNotificationsAsync: jest.fn(async () => []),
  dismissNotificationAsync: jest.fn(async () => {}),
}));

const api = jest.mocked(Notifications);
const med = { id: 1, profileId: 1, name: 'Losartana', strength: '50 mg', doseAmount: 1, unit: 'comprimido' } as MedicationRow;
const owner = { id: 1, name: 'Ana', isOwner: true } as ProfileRow;
const at = new Date(2026, 11, 12, 8, 0);
const reminder: PlannedReminder = { id: `dose-1-${at.getTime()}`, medicationId: 1, scheduledAt: at, at };

const sync = (plan: PlannedReminder[]) => syncReminders(plan, new Map([[1, med]]), new Map([[1, owner]]));
const setExact = (granted: boolean) => api.getExactAlarmPermissionsAsync.mockResolvedValue({ granted } as never);
const current = reminderContent(med, owner);
const setScheduled = (...items: { identifier: string; data: object; title?: string; body?: string }[]) =>
  api.getAllScheduledNotificationsAsync.mockResolvedValue(
    items.map((i) => ({ identifier: i.identifier, content: { title: current.title, body: current.body, ...i, data: i.data } })) as never,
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

test('reagenda quando o texto muda: quantidade, nome ou perfil (A3)', async () => {
  setScheduled({ identifier: reminder.id, data: { at: at.getTime(), exact: true }, body: '1 comprimido · hora da sua dose' });
  await syncReminders([reminder], new Map([[1, { ...med, doseAmount: 2 }]]), new Map([[1, owner]]));
  expect(api.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  expect(api.scheduleNotificationAsync.mock.calls[0][0].content.body).toContain('2');
});

test('um lembrete recusado não impede os outros, e a falha fica contada (B12)', async () => {
  const later = { ...reminder, id: 'dose-1-2', at: new Date(at.getTime() + 3_600_000) };
  const third = { ...reminder, id: 'dose-1-3', at: new Date(at.getTime() + 7_200_000) };
  api.scheduleNotificationAsync.mockRejectedValueOnce(new Error('sistema recusou'));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  const result = await sync([reminder, later, third]);
  expect(api.scheduleNotificationAsync).toHaveBeenCalledTimes(3);
  expect(result).toMatchObject({ failed: 1, attempted: 3 });
  expect(getReminderHealth()).toMatchObject({ failed: 1, attempted: 3 });
  // Na rodada seguinte, tudo certo: o aviso some.
  await sync([reminder, later, third]);
  expect(getReminderHealth().failed).toBe(0);
});

describe('aviso para abrir o app (A4)', () => {
  const continueAt = new Date(at.getTime() + 60_000);

  test('agenda sem nome de remédio, logo depois do último lembrete', async () => {
    await syncReminders([reminder], new Map([[1, med]]), new Map([[1, owner]]), continueAt);
    const request = api.scheduleNotificationAsync.mock.calls.find((c) => c[0].identifier === CONTINUE_NOTICE_ID)?.[0];
    expect(request).toMatchObject({ content: CONTINUE_NOTICE_CONTENT, trigger: { type: 'date', date: continueAt } });
    expect(JSON.stringify(request?.content)).not.toContain('Losartana');
  });

  test('não reagenda igual e cancela quando o plano passa a cobrir tudo', async () => {
    setScheduled(
      { identifier: reminder.id, data: { at: at.getTime(), exact: true } },
      { identifier: CONTINUE_NOTICE_ID, data: { at: continueAt.getTime() } },
    );
    await syncReminders([reminder], new Map([[1, med]]), new Map([[1, owner]]), continueAt);
    expect(api.scheduleNotificationAsync).not.toHaveBeenCalled();
    await syncReminders([reminder], new Map([[1, med]]), new Map([[1, owner]]), null);
    expect(api.cancelScheduledNotificationAsync).toHaveBeenCalledWith(CONTINUE_NOTICE_ID);
  });
});

test('tira da central só os avisos de dose que o filtro aponta (A1)', async () => {
  api.getPresentedNotificationsAsync.mockResolvedValue([
    { request: { identifier: reminder.id, content: { data: { kind: 'dose', medicationId: 1, scheduledAt: at.getTime() } } } },
    { request: { identifier: 'alert-stock-1', content: { data: { kind: 'alert', reason: 'stock', medicationId: 1 } } } },
  ] as never);
  const filter = jest.fn((shown: { identifier: string }[]) => shown.map((s) => s.identifier));
  await dismissResolvedReminders(filter);
  expect(filter).toHaveBeenCalledWith([{ identifier: reminder.id, medicationId: 1, scheduledAt: at }]);
  expect(api.dismissNotificationAsync.mock.calls).toEqual([[reminder.id]]);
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
