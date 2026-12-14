import { useMemo } from 'react';

import { useActiveMedications, usePrescriptions, useProfiles, useTripPacked, useTripProfiles } from '@/data/hooks';
import type { TripSources } from '@/data/trip-view';

/** Tudo o que `buildTripView` precisa, atualizado quando o banco muda. */
export function useTripSources(): TripSources {
  const profiles = useProfiles();
  const medications = useActiveMedications();
  const prescriptions = usePrescriptions();
  const tripProfiles = useTripProfiles();
  const tripPacked = useTripPacked();
  return useMemo(
    () => ({ profiles, medications, prescriptions, tripProfiles, tripPacked }),
    [profiles, medications, prescriptions, tripProfiles, tripPacked],
  );
}
