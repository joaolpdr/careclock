import { router } from 'expo-router';
import { View } from 'react-native';

import { pendingLabel, tripDates, tripPeople, tripTitle, type TripView } from '@/data/trip-view';
import type { LocalDate } from '@/domain/types';
import { formatDateBR, formatDayMonth } from '@/lib/format';

import { Icon } from './icon';
import { AppText, Badge, Badges, Card, Highlight, Row } from './primitives';

/** Uma viagem na lista (T35). Passada mostra só o que foi, sem pendência. */
export function TripCard({
  view,
  today,
  highlightDeparture = false,
}: {
  view: TripView;
  today: LocalDate;
  /** Marca-texto na data de ida: só na próxima viagem da lista. */
  highlightDeparture?: boolean;
}) {
  const { trip, phase, items, packedCount, pending, packedMeds } = view;
  const title = tripTitle(trip);
  const people = tripPeople(view);
  const dates = tripDates(trip, today);
  const packed =
    phase === 'PAST'
      ? packedMeds.length
        ? `${packedMeds.length} na mala`
        : null
      : items.length
        ? `${packedCount} de ${items.length} na mala`
        : 'Nenhum remédio para levar';
  const issues = pending.total ? pendingLabel(pending) : null;
  const ongoing = phase === 'ONGOING' ? 'Em andamento' : null;

  return (
    <Card
      onPress={() => router.push(`/viagem/${trip.id}`)}
      accessibilityLabel={[title, dates, people, ongoing, issues, packed].filter(Boolean).join(', ')}>
      <Row gap={12}>
        <View style={{ flex: 1 }}>
          <AppText variant="subheading">{title}</AppText>
          {highlightDeparture ? (
            <View style={{ marginTop: 2, marginBottom: 2 }}>
              <Highlight>
                <AppText variant="bodyStrong">
                  Ida em {trip.departureOn.startsWith(today.slice(0, 4)) ? formatDayMonth(trip.departureOn) : formatDateBR(trip.departureOn)}
                </AppText>
              </Highlight>
            </View>
          ) : null}
          <AppText variant="small" color="textSecondary">
            {[dates, people].filter(Boolean).join(' · ')}
          </AppText>
          {ongoing || issues || packed ? (
            <Badges>
              {ongoing ? <Badge label={ongoing} tone="brand" /> : null}
              {issues ? <Badge label={issues} tone="warn" icon="warning" /> : null}
              {packed ? <Badge label={packed} /> : null}
            </Badges>
          ) : null}
        </View>
        <Icon name="chevron" size={15} color="textSecondary" />
      </Row>
    </Card>
  );
}
