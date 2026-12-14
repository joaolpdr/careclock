import { useMemo } from 'react';

import { addDays, parseLocalDate, toLocalDate } from '@/domain/dates';

import { buildAlerts, type CareAlerts } from './alerts';
import { useActiveMedications, useDoseRecords, useLateTolerance, usePrescriptions, useProfiles } from './hooks';
import { buildMedicationView, latestPrescriptionByMedication } from './medication-view';

/** Alertas de todas as pessoas, sempre em dia com o banco e com o relógio da tela. */
export function useAlerts(now: Date): CareAlerts {
  const meds = useActiveMedications();
  const profiles = useProfiles();
  const prescriptions = usePrescriptions();
  const tolerance = useLateTolerance();
  const dayKey = toLocalDate(now);
  const [from, to] = useMemo(() => {
    const today = parseLocalDate(dayKey);
    return [addDays(today, -1), addDays(today, 1)];
  }, [dayKey]);
  const logs = useDoseRecords(from, to);

  return useMemo(() => {
    const profilesById = new Map(profiles.map((p) => [p.id, p]));
    const latest = latestPrescriptionByMedication(prescriptions);
    const views = meds.map((m) => buildMedicationView(m, profilesById, latest, now));
    return buildAlerts(views, logs, now, tolerance);
  }, [meds, profiles, prescriptions, logs, now, tolerance]);
}
