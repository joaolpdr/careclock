import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { Alert, Share, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useNow, useTrips } from '@/data/hooks';
import { buildTripView, medicationTitle, pendingSummary, tripDates, tripPeople, tripShareText, tripTitle } from '@/data/trip-view';
import { repositories } from '@/db/client';
import { formatDateBR, formatDayMonth, todayLocal } from '@/lib/format';
import { Icon } from '@/ui/icon';
import { AppText, Badge, Badges, Button, Highlight, ListGroup, ListRow, Notice, Screen, ScreenTitle, SectionTitle } from '@/ui/primitives';
import { TripItemCard } from '@/ui/trip-item';
import { useTripSources } from '@/ui/trip-sources';

/** T6 — O que levar na viagem (US-27 a US-30). */
export default function TripDetailScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const trip = useTrips().find((t) => t.id === id);
  const sources = useTripSources();
  const now = useNow();
  const view = useMemo(() => (trip ? buildTripView(trip, sources, now) : null), [trip, sources, now]);

  if (!trip || !view) return null;
  const { phase, items, days, pending, packedCount, packedMeds } = view;
  const title = tripTitle(trip);
  const people = tripPeople(view);
  const past = phase === 'PAST';
  const today = todayLocal(now);
  const departure = trip.departureOn.startsWith(today.slice(0, 4)) ? formatDayMonth(trip.departureOn) : formatDateBR(trip.departureOn);

  const share = async () => {
    try {
      await Share.share({ message: tripShareText(view), title: `Remédios: ${title}` });
    } catch (e) {
      Alert.alert('Não foi possível compartilhar', e instanceof Error ? e.message : String(e));
    }
  };

  const confirmRemove = () =>
    Alert.alert('Excluir esta viagem?', 'Apaga as datas e o que foi marcado na mala. Os remédios continuam cadastrados. Não dá para desfazer.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Excluir viagem',
        style: 'destructive',
        onPress: () => {
          repositories.trips.remove(trip.id);
          router.back();
        },
      },
    ]);

  return (
    <Screen
      edges={['left', 'right', 'bottom']}
      footer={
        items.length ? <Button title="Compartilhar lista" icon={<Icon name="share" size={18} color="onBrand" />} onPress={share} /> : undefined
      }>
      <ScreenTitle
        title={title}
        subtitle={
          <View style={{ gap: Spacing.one }}>
            {/* Marca-texto na data de ida (docs/DESIGN.md, item 2); viagem passada não pede atenção. */}
            {!past ? (
              <Highlight>
                <AppText variant="heading">Ida em {departure}</AppText>
              </Highlight>
            ) : null}
            <AppText color="textSecondary">{[tripDates(trip, today), people].filter(Boolean).join(' · ')}</AppText>
          </View>
        }
      />
      <Badges>
        {phase === 'ONGOING' ? <Badge label="Em andamento" tone="brand" /> : null}
        <Badge label={`${days} ${days === 1 ? 'dia' : 'dias'}`} icon="calendar" />
        {!past && trip.marginDays ? <Badge label={`+${trip.marginDays} de margem`} /> : null}
        {!past ? <Badge label={`${items.length} ${items.length === 1 ? 'remédio' : 'remédios'}`} icon="pill" /> : null}
      </Badges>

      {pending.total ? (
        <View style={{ marginTop: Spacing.three }}>
          <Notice
            icon="warning"
            tone="warn"
            title={phase === 'ONGOING' ? 'Resolva o quanto antes' : 'Resolva antes de viajar'}
            text={`${pendingSummary(pending)}.`}
          />
        </View>
      ) : null}

      {past ? (
        <>
          <SectionTitle title="O que foi na mala" />
          {packedMeds.length ? (
            <ListGroup>
              {packedMeds.map((med, i) => (
                <ListRow
                  key={med.id}
                  title={medicationTitle(med)}
                  last={i === packedMeds.length - 1}
                  onPress={() => router.push(`/remedio/${med.id}`)}
                />
              ))}
            </ListGroup>
          ) : (
            <AppText color="textSecondary">Nenhum remédio em uso foi marcado nesta viagem.</AppText>
          )}
        </>
      ) : (
        <>
          <SectionTitle title="O que levar" trailing={items.length ? `${packedCount} de ${items.length} separados` : undefined} />
          {phase === 'ONGOING' && items.length ? (
            <AppText variant="small" color="textSecondary" style={{ marginBottom: 10 }}>
              Quantidades de agora até a volta{trip.marginDays ? ', com a margem' : ''}.
            </AppText>
          ) : null}
          {items.length ? (
            <View style={styles.list}>
              {items.map((item) => (
                <TripItemCard
                  key={item.med.id}
                  item={item}
                  trip={trip}
                  phase={phase}
                  showPerson={view.people.length > 1}
                  onToggle={() => repositories.trips.setPacked(trip.id, item.med.id, !item.packed)}
                />
              ))}
            </View>
          ) : (
            <AppText color="textSecondary">
              {people ? 'Quem vai não tem remédio para tomar nessas datas.' : 'Ninguém está nesta viagem. Edite para escolher quem vai.'}
            </AppText>
          )}
          {view.hasControlled ? (
            <View style={{ marginTop: Spacing.three }}>
              <Notice icon="prescription" title="Controle especial" text="Leve a receita (ou uma cópia) na bagagem de mão." />
            </View>
          ) : null}
        </>
      )}

      <View style={styles.actions}>
        {!past ? (
          <Button
            title="Editar viagem"
            variant="secondary"
            icon={<Icon name="edit" size={18} />}
            onPress={() => router.push({ pathname: '/viagem/nova', params: { id: String(trip.id) } })}
          />
        ) : null}
        <Button title="Excluir viagem" variant="dangerGhost" onPress={confirmRemove} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10 },
  actions: { gap: Spacing.two, marginTop: Spacing.four },
});
