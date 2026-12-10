import { and, asc, desc, eq } from 'drizzle-orm';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';

import { db } from '@/db/client';
import { SettingKeys } from '@/db/repositories/settings';
import { appSettings, medications, prescriptions, profiles } from '@/db/schema';

/** Titular primeiro, depois dependentes. Atualiza sozinho quando o banco muda. */
export function useProfiles() {
  return useLiveQuery(db.select().from(profiles).orderBy(desc(profiles.isOwner), asc(profiles.id))).data;
}

export function useActiveMedications() {
  return useLiveQuery(
    db.select().from(medications).where(eq(medications.archived, false)).orderBy(asc(medications.name)),
  ).data;
}

export function useArchivedMedications(profileId: number) {
  return useLiveQuery(
    db
      .select()
      .from(medications)
      .where(and(eq(medications.profileId, profileId), eq(medications.archived, true)))
      .orderBy(desc(medications.endedOn)),
    [profileId],
  ).data;
}

export function useMedication(id: number) {
  return useLiveQuery(db.select().from(medications).where(eq(medications.id, id)), [id]).data[0];
}

/** Todas as receitas, da mais recente para a mais antiga (a vigente de cada remédio é a primeira). */
export function usePrescriptions() {
  return useLiveQuery(
    db.select().from(prescriptions).orderBy(desc(prescriptions.issuedOn), desc(prescriptions.id)),
  ).data;
}

/** Onboarding concluído = existe titular e o consentimento LGPD foi dado. */
export function useOnboardingState() {
  const owners = useLiveQuery(db.select().from(profiles).where(eq(profiles.isOwner, true))).data;
  const consent = useLiveQuery(
    db.select().from(appSettings).where(eq(appSettings.key, SettingKeys.healthDataConsentAt)),
  ).data;
  return { owner: owners[0], consentAt: consent[0]?.value, done: owners.length > 0 && consent.length > 0 };
}
