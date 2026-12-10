import { asc, desc, eq } from 'drizzle-orm';

import { profiles, type NewProfileRow, type ProfileRow } from '../schema';
import type { AppDatabase } from '../types';

export type ProfileInput = Pick<NewProfileRow, 'name' | 'relationship' | 'birthDate' | 'color'>;

export function createProfileRepository(db: AppDatabase) {
  const validateName = (name: string) => {
    if (!name.trim()) throw new Error('Informe o nome');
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
      const row = db.update(profiles).set(input).where(eq(profiles.id, id)).returning().get();
      if (!row) throw new Error('Perfil não encontrado');
      return row;
    },

    /** Remove um dependente e todos os seus medicamentos (cascade). */
    remove(id: number): void {
      const profile = this.get(id);
      if (!profile) throw new Error('Perfil não encontrado');
      if (profile.isOwner) throw new Error('O titular não pode ser removido');
      db.delete(profiles).where(eq(profiles.id, id)).run();
    },
  };
}

export type ProfileRepository = ReturnType<typeof createProfileRepository>;
