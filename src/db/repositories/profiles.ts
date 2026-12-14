import { asc, desc, eq } from 'drizzle-orm';

import { enqueue, enqueuePatientRemoval } from '@/sync/outbox';
import { changedFields, patientData } from '@/sync/to-wire';

import { medications, profiles, type NewProfileRow, type ProfileRow } from '../schema';
import type { AppDatabase } from '../types';

export type ProfileInput = Pick<NewProfileRow, 'name' | 'relationship' | 'birthDate' | 'color'>;

export function createProfileRepository(db: AppDatabase) {
  const validateName = (name: string) => {
    if (!name.trim()) throw new Error('Informe o nome');
  };

  const change = (tx: AppDatabase, id: number, values: Partial<NewProfileRow>): ProfileRow => {
    const before = tx.select().from(profiles).where(eq(profiles.id, id)).get();
    if (!before) throw new Error('Perfil não encontrado');
    const after = tx.update(profiles).set(values).where(eq(profiles.id, id)).returning().get();
    const data = changedFields(patientData(before), patientData(after));
    if (data) enqueue(tx, after.uid, { fn: 'update_patient', args: { p_patient: after.uid, p_data: data } });
    return after;
  };

  return {
    /** Titular primeiro, depois dependentes por ordem de cadastro. */
    list(): ProfileRow[] {
      return db.select().from(profiles).orderBy(desc(profiles.isOwner), asc(profiles.id)).all();
    },

    get(id: number): ProfileRow | undefined {
      return db.select().from(profiles).where(eq(profiles.id, id)).get();
    },

    getOwner(): ProfileRow | undefined {
      return db.select().from(profiles).where(eq(profiles.isOwner, true)).get();
    },

    createOwner(input: ProfileInput): ProfileRow {
      validateName(input.name);
      if (this.getOwner()) throw new Error('Já existe um titular cadastrado');
      return db
        .insert(profiles)
        .values({ ...input, isOwner: true, relationship: null })
        .returning()
        .get();
    },

    createDependent(input: ProfileInput): ProfileRow {
      validateName(input.name);
      return db.insert(profiles).values({ ...input, isOwner: false }).returning().get();
    },

    update(id: number, input: Partial<ProfileInput>): ProfileRow {
      if (input.name !== undefined) validateName(input.name);
      return db.transaction((tx) => change(tx as unknown as AppDatabase, id, input));
    },

    /** Fixa o fuso do paciente (ou volta a seguir o aparelho, com null) nele e nos remédios dele. */
    setTimeZone(id: number, timeZone: string | null): void {
      if (timeZone) new Intl.DateTimeFormat('en-US', { timeZone }); // lança erro se o fuso não existe
      db.transaction((tx) => {
        change(tx as unknown as AppDatabase, id, { timeZone });
        tx.update(medications).set({ timeZone }).where(eq(medications.profileId, id)).run();
      });
    },

    /** Remove um dependente e todos os seus medicamentos (cascade). */
    remove(id: number): void {
      const profile = this.get(id);
      if (!profile) throw new Error('Perfil não encontrado');
      if (profile.isOwner) throw new Error('O titular não pode ser removido');
      db.transaction((t) => {
        const tx = t as unknown as AppDatabase;
        enqueuePatientRemoval(tx, profile.uid);
        tx.delete(profiles).where(eq(profiles.id, id)).run();
      });
    },
  };
}

export type ProfileRepository = ReturnType<typeof createProfileRepository>;
