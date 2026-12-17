import { historyEntries } from '../history';

const at = (h: number) => new Date(2026, 11, 5, h);
const owner = { medicationId: 1, schedule: { kind: 'FIXED_TIMES' as const } };
const rec = (h: number, status = 'TAKEN', medicationId = 1) => ({ medicationId, doseKey: `2026-12-05T${String(h).padStart(2, '0')}:00`, scheduledAt: at(h), status });

describe('historyEntries', () => {
  it('mantém os registros do horário antigo, em ordem, sem repetir os do plano atual', () => {
    const old = rec(8);
    const now = rec(9);
    const entries = historyEntries([at(9), at(21)], [now, old, rec(10, 'SNOOZED'), rec(7, 'TAKEN', 2)], owner);
    expect(entries).toEqual([
      { at: at(8), record: old },
      { at: at(9), record: now },
      { at: at(21), record: undefined },
    ]);
  });
});
