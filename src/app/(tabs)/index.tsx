import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useActiveMedications, useOnboardingState, useProfiles } from '@/data/hooks';
import { dosesForDay, periodOf, type DayPeriod, type TodayDose } from '@/data/medication-view';
import { useTheme } from '@/hooks/use-theme';
import { formatDose, formatLongDate, formatTime, greeting } from '@/lib/format';
import { ProfileFilter, profileLabel, type ProfileFilterValue } from '@/ui/profile-filter';
import { AppText, Button, EmptyState, Screen } from '@/ui/primitives';

/** T1 / T19 — Hoje: doses do dia (US-14) ou o estado vazio do 1º uso (US-01). */
export default function TodayScreen() {
  const now = new Date();
  const { owner } = useOnboardingState();
  const profiles = useProfiles();
  const meds = useActiveMedications();
  const [filter, setFilter] = useState<ProfileFilterValue>('all');

  const profilesById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const doses = useMemo(
    () => dosesForDay(meds, profilesById, new Date()).filter((d) => filter === 'all' || d.med.profileId === filter),
    [meds, profilesById, filter],
  );

  const header = (
    <View style={styles.header}>
      <AppText variant="small" color="textSecondary">
        {formatLongDate(now)}
      </AppText>
      <AppText variant="title" accessibilityRole="header">
        {meds.length ? `${greeting(now)}, ${owner?.name ?? ''}` : `Olá, ${owner?.name ?? ''}`}
      </AppText>
    </View>
  );

  if (!meds.length) {
    return (
      <Screen>
        {header}
        <EmptyState icon="💊" title="Vamos cadastrar o 1º remédio?" text="Leva menos de 1 minuto. Tenha a caixa por perto.">
          <Button title="📷  Escanear a caixa" onPress={() => router.push('/cadastro/escanear')} />
          <Button title="🔍  Buscar pelo nome" variant="secondary" onPress={() => router.push('/cadastro')} />
          <AppText variant="small" color="textSecondary" style={{ textAlign: 'center', marginTop: Spacing.three }}>
            Cuida de alguém? Adicione a família na aba Família.
          </AppText>
        </EmptyState>
      </Screen>
    );
  }

  const groups = new Map<DayPeriod, TodayDose[]>();
  for (const dose of doses) {
    const period = periodOf(dose.at);
    groups.set(period, [...(groups.get(period) ?? []), dose]);
  }

  return (
    <Screen>
      {header}
      <ProfileFilter profiles={profiles} value={filter} onChange={setFilter} />
      {doses.length === 0 ? (
        <AppText color="textSecondary" style={{ marginTop: Spacing.four }}>
          Nenhuma dose hoje para esta pessoa.
        </AppText>
      ) : null}
      {[...groups.entries()].map(([period, items]) => (
        <View key={period}>
          <AppText variant="eyebrow" color="textSecondary" style={styles.period} accessibilityRole="header">
            {period}
          </AppText>
          <View style={{ gap: Spacing.two }}>
            {items.map((dose) => (
              <DoseRow key={dose.key} dose={dose} past={dose.at < now} />
            ))}
          </View>
        </View>
      ))}
    </Screen>
  );
}

function DoseRow({ dose, past }: { dose: TodayDose; past: boolean }) {
  const theme = useTheme();
  const time = formatTime(dose.at);
  const who = profileLabel(dose.profile);
  const name = [dose.med.name, dose.med.strength].filter(Boolean).join(' ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${time}, ${name}, ${who}, ${formatDose(dose.med.doseAmount, dose.med.unit)}`}
      onPress={() => router.push(`/remedio/${dose.med.id}`)}
      style={({ pressed }) => [
        styles.dose,
        { backgroundColor: theme.backgroundElement, borderLeftColor: dose.profile?.color ?? theme.brand, opacity: pressed ? 0.7 : past ? 0.6 : 1 },
      ]}>
      <AppText variant="bodyStrong" style={styles.doseTime}>
        {time}
      </AppText>
      <View style={{ flex: 1 }}>
        <AppText variant="bodyStrong">{name}</AppText>
        <AppText variant="small" color="textSecondary">
          {who} · {formatDose(dose.med.doseAmount, dose.med.unit)}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { marginTop: Spacing.two, marginBottom: Spacing.three, gap: 2 },
  period: { marginTop: 20, marginBottom: Spacing.two },
  dose: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: Radius.md, borderLeftWidth: 5, paddingVertical: 14, paddingHorizontal: 14, minHeight: 64 },
  doseTime: { width: 54 },
});
