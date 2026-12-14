import { and, asc, desc, eq, gte, lt } from 'drizzle-orm';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useEffect, useMemo, useState } from 'react';

import { db } from '@/db/client';
import { DEFAULT_LATE_TOLERANCE_MINUTES } from '@/domain/dose-state';
import { SettingKeys } from '@/db/repositories/settings';
import { appSettings, doseLogs, doseSnoozes, medications, prescriptions, profiles, tripPacked, tripProfiles, trips } from '@/db/schema';

import { mergeDoseRecords, type DoseRecord } from './dose-records';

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

/** Registros e adiamentos de dose com horário previsto em `[from, to)`. Passe datas estáveis (ex.: início do dia). */
export function useDoseRecords(from: Date, to: Date, medicationId?: number): DoseRecord[] {
  const deps = [from.getTime(), to.getTime(), medicationId];
  const logWindow = and(gte(doseLogs.scheduledAt, from), lt(doseLogs.scheduledAt, to));
  const logs = useLiveQuery(
    db.select().from(doseLogs).where(medicationId ? and(logWindow, eq(doseLogs.medicationId, medicationId)) : logWindow),
    deps,
  ).data;
  const snoozeWindow = and(gte(doseSnoozes.scheduledAt, from), lt(doseSnoozes.scheduledAt, to));
  const snoozes = useLiveQuery(
    db.select().from(doseSnoozes).where(medicationId ? and(snoozeWindow, eq(doseSnoozes.medicationId, medicationId)) : snoozeWindow),
    deps,
  ).data;
  return useMemo(() => mergeDoseRecords(logs, snoozes), [logs, snoozes]);
}

export function useLateTolerance(): number {
  const row = useLiveQuery(
    db.select().from(appSettings).where(eq(appSettings.key, SettingKeys.lateToleranceMinutes)),
  ).data[0];
  const value = Number(row?.value);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_LATE_TOLERANCE_MINUTES;
}

/** Viagens pela data de partida, da mais próxima para a mais distante. */
export function useTrips() {
  return useLiveQuery(db.select().from(trips).orderBy(asc(trips.departureOn), asc(trips.id))).data;
}

/** Quem vai em cada viagem (todas as viagens). */
export function useTripProfiles() {
  return useLiveQuery(db.select().from(tripProfiles)).data;
}

/** Remédios já separados na mala (todas as viagens). */
export function useTripPacked() {
  return useLiveQuery(db.select().from(tripPacked)).data;
}

/** Relógio que avança a cada minuto, para "atrasada há…" e "próxima" mudarem sozinhos. */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
