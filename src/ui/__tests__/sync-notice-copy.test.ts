import type { Operation } from '@/sync/types';

import { syncNoticeCopy, type SyncNoticeNames } from '../sync-notice-copy';

const names: SyncNoticeNames = {
  medication: (uid) => (uid === 'med' ? 'Losartana' : undefined),
  patient: (uid) => (uid === 'maria' ? 'Maria' : undefined),
};

const dose: Operation = {
  fn: 'record_dose',
  args: {
    p_id: 'r',
    p_medication: 'med',
    p_scheduled_at: '2026-12-12T11:00:00Z',
    p_status: 'TAKEN',
    p_amount: 1,
    p_taken_at: '2026-12-12T11:05:00Z',
    p_note: null,
    p_recorded_at: '2026-12-12T11:05:00Z',
    p_movement_id: null,
    p_clock: null,
  },
};

const copy = (kind: string, payload: Record<string, unknown>, patientUid = 'maria') =>
  syncNoticeCopy({ kind: kind as never, patientUid, payload }, names);

describe('avisos da sincronização', () => {
  it('dose já registrada: quem, quando, e o que fazer se a dose foi dada duas vezes', () => {
    const text = copy('already_recorded', {
      operation: dose,
      result: { status: 'already_recorded', recorded_by_name: 'João', record_status: 'TAKEN', taken_at: '2026-12-12T11:02:00Z' },
    });
    expect(text.title).toBe('Esta dose já tinha sido registrada');
    expect(text.text).toContain('Losartana');
    expect(text.text).toContain('João já tinha registrado como tomada');
    expect(text.text).toContain('Se você também deu a dose');
  });

  it('cada tipo tem um texto próprio, sem código técnico', () => {
    const all = [
      copy('rejected', { operation: dose, error: 'invalid' }),
      copy('rejected', { operation: { fn: 'create_patient', args: { p_id: 'maria', p_display_name: 'Ana', p_data: { name: 'Maria' } } }, error: 'consent_required' }),
      copy('conflict', { operation: dose, result: { status: 'conflict' } }),
      copy('access_lost', { name: 'Pedro', unsent: 2 }, 'pedro'),
      copy('photo_not_sent', { prescription: 'p', medication: 'med' }),
      copy('not_started', { name: 'Ana', reason: 'self_exists' }, 'ana'),
      copy('not_started', { name: 'Ana', reason: 'invalid_data', detail: 'Losartana: nome longo demais' }, 'ana'),
    ];
    expect(all.map((c) => c.title)).toEqual([
      'Uma alteração não foi aceita',
      'Maria não foi para a conta',
      'Dois registros para a mesma dose',
      'Você não acompanha mais Pedro',
      'A foto de uma receita não foi enviada',
      'Ana ficou só neste celular',
      'Ana ainda não foi para a conta',
    ]);
    for (const c of all) expect(c.text).not.toMatch(/invalid|consent_required|http_/);
    expect(all[3].text).toContain('2 alterações não chegaram a ser enviadas');
    expect(all[1].text).toContain('Falta a sua autorização');
  });
});
