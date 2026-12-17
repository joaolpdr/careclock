import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useNow, useTrips } from '@/data/hooks';
import { buildTripView, splitTrips } from '@/data/trip-view';
import { todayLocal } from '@/lib/format';
import { Icon } from '@/ui/icon';
import { AppText, Button, EmptyState, Screen, ScreenTitle, SectionTitle } from '@/ui/primitives';
import { TripCard } from '@/ui/trip-card';
import { useTripSources } from '@/ui/trip-sources';

/** T35 / T36 — Viagens (US-27, US-30). */
export default function TripsScreen() {
  const trips = useTrips();
  const sources = useTripSources();
  const now = useNow();
  const today = todayLocal(now);

  const { next, past } = useMemo(() => {
    const split = splitTrips(trips, todayLocal(now));
    const toView = (trip: (typeof trips)[number]) => buildTripView(trip, sources, now);
    return { next: split.next.map(toView), past: split.past.map(toView) };
  }, [trips, sources, now]);

  const newTrip = (
    <Button
      title="Nova viagem"
      icon={<Icon name="plus" size={18} color="onBrand" />}
      style={{ marginTop: Spacing.four }}
      onPress={() => router.push('/viagem/nova')}
    />
  );

  return (
    <Screen>
      <ScreenTitle title="Viagens" />

      {trips.length === 0 ? (
        <EmptyState
          icon="trip"
          title="Vai viajar?"
          text="Diga as datas e quem vai. Calculamos quanto de cada remédio levar e avisamos o que comprar antes.">
          {newTrip}
        </EmptyState>
      ) : (
        <>
          <SectionTitle title="Próximas" />
          {next.length ? (
            <View style={styles.list}>
              {next.map((view, i) => (
                // Marca-texto na data de ida da próxima viagem (docs/DESIGN.md, item 2): uma por tela.
                <TripCard key={view.trip.id} view={view} today={today} highlightDeparture={i === 0 && view.phase === 'UPCOMING'} />
              ))}
            </View>
          ) : (
            <AppText color="textSecondary">Nenhuma viagem marcada.</AppText>
          )}
          {newTrip}

          {past.length ? (
            <>
              <SectionTitle title="Passadas" />
              <View style={styles.list}>
                {past.map((view) => (
                  <TripCard key={view.trip.id} view={view} today={today} />
                ))}
              </View>
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10 },
});
