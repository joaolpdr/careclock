import { repositories } from '@/db/client';
import { dismissReminder } from '@/notifications/reminders';

import { chooseTakenAt, skipDose, takeDose } from '../dose-actions';
import { reminderId } from '../reminder-plan';

const scheduledAt = new Date(2026, 11, 10, 8, 0);
const med = { id: 1, scheduleKind: 'FIXED_TIMES', timeZone: null };
const takenByOther = {
  medicationId: 1,
  scheduledAt,
  doseKey: '2026-12-10T08:00',
  status: 'TAKEN',
  recordedByProfileId: 9,
};

jest.mock('@/db/client', () => {
  const chain = { from: () => chain, where: () => chain, get: () => mockMed };
  return {
    db: { select: () => chain },
    repositories: {
      profiles: { getOwner: () => ({ id: 1 }) },
      doseLogs: { between: jest.fn(() => []), record: jest.fn() },
    },
  };
});
jest.mock('@/notifications/reminders', () => ({ dismissReminder: jest.fn() }));

// O jest.mock acima sobe para o topo do arquivo; a variável é lida só quando a função roda.
// eslint-disable-next-line no-var
var mockMed: typeof med | undefined = med;

const logs = jest.mocked(repositories.doseLogs);

beforeEach(() => {
  jest.clearAllMocks();
  mockMed = med;
  logs.between.mockReturnValue([]);
});

describe('takeDose / skipDose nunca gravam por cima (A1)', () => {
  it('grava quando a dose está sem registro', () => {
    expect(takeDose(1, scheduledAt)).toBe('recorded');
    expect(logs.record).toHaveBeenCalledWith(1, scheduledAt, 'TAKEN', expect.any(Date), expect.objectContaining({ recordedByProfileId: 1 }));
    expect(dismissReminder).toHaveBeenCalledWith(reminderId(1, scheduledAt));
  });

  it('não grava se alguém já registrou, mas tira o aviso da central', () => {
    logs.between.mockReturnValue([takenByOther] as never);
    expect(takeDose(1, scheduledAt)).toBe('alreadyRecorded');
    expect(skipDose(1, scheduledAt, null)).toBe('alreadyRecorded');
    expect(logs.record).not.toHaveBeenCalled();
    expect(dismissReminder).toHaveBeenCalledWith(reminderId(1, scheduledAt));
  });

  it('acha o registro pela identidade da dose, mesmo com outro instante (fuso)', () => {
    logs.between.mockReturnValue([{ ...takenByOther, scheduledAt: new Date(scheduledAt.getTime() + 3_600_000) }] as never);
    expect(takeDose(1, scheduledAt)).toBe('alreadyRecorded');
  });

  it('substitui só quando pedido explicitamente, depois da confirmação', () => {
    logs.between.mockReturnValue([takenByOther] as never);
    expect(takeDose(1, scheduledAt, new Date(), { replace: true })).toBe('recorded');
    expect(logs.record).toHaveBeenCalledTimes(1);
  });

  it('remédio excluído: avisa com erro, sem gravar', () => {
    mockMed = undefined;
    expect(() => takeDose(1, scheduledAt)).toThrow('Medicamento não encontrado');
    expect(logs.record).not.toHaveBeenCalled();
  });
});

describe('chooseTakenAt (A5)', () => {
  const d = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);

  it('prevista 23:00, tomada 00:30 → 00:30 do dia seguinte', () => {
    expect(chooseTakenAt(d(10, 23), 0, 30, d(11, 1))).toEqual(d(11, 0, 30));
  });

  it('prevista 00:00, tomada 23:50 → 23:50 da véspera', () => {
    expect(chooseTakenAt(d(11, 0), 23, 50, d(11, 0, 5))).toEqual(d(10, 23, 50));
  });

  it('mesmo dia quando é o mais perto', () => {
    expect(chooseTakenAt(d(10, 8), 7, 40, d(10, 9))).toEqual(d(10, 7, 40));
  });

  it('nunca no futuro: o horário mais perto ainda não chegou', () => {
    expect(chooseTakenAt(d(10, 23), 0, 30, d(10, 23, 10))).toBeNull();
    expect(chooseTakenAt(d(10, 8), 9, 0, d(10, 8, 30))).toBeNull();
  });

  it('virada de mês', () => {
    expect(chooseTakenAt(new Date(2026, 11, 31, 23, 30), 0, 15, new Date(2027, 0, 1, 1))).toEqual(new Date(2027, 0, 1, 0, 15));
  });
});
