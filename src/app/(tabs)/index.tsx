import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useActiveMedications, useOnboardingState, useProfiles } from '@/data/hooks';
import { dosesForDay, periodOf, type DayPeriod, type TodayDose } from '@/data/medication-view';
import { useTheme } from '@/hooks/use-theme';
import { formatDose, formatLongDate, formatTime } from '@/lib/format';
import { FridgeChart, Highlight } from '@/ui/fridge-chart';
import { Icon, type IconName } from '@/ui/icon';
import { ProfileFilter, profileLabel, type ProfileFilterValue } from '@/ui/profile-filter';
import { AppText, Avatar, Button, EmptyState, Screen } from '@/ui/primitives';

const PERIOD_ICON: Record<DayPeriod, IconName> = { Madrugada: 'night', Manhã: 'dawn', Tarde: 'morning', Noite: 'night' };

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

  // O título responde à pergunta de quem abre o app: "o que tenho que fazer agora?".
  const next = doses.find((d) => d.at >= now);
  const people = new Set(doses.map((d) => d.med.profileId)).size;
  const summary = `${doses.length} dose${doses.length === 1 ? '' : 's'} hoje${people > 1 ? ` · ${people} pessoas` : ''}`;

  const header = (
    <View style={styles.header}>
      <AppText variant="smallStrong" color="textSecondary">
        {formatLongDate(now)}
      </AppText>
      {meds.length ? (
        <>
          {next ? (
            <View style={styles.headline} accessible accessibilityRole="header" accessibilityLabel={`Próxima dose às ${formatTime(next.at)}`}>
              <AppText variant="display">Próxima às </AppText>
              <Highlight>
                <AppText variant="display" style={{ fontVariant: ['tabular-nums'] }}>
                  {formatTime(next.at)}
                </AppText>
              </Highlight>
            </View>
          ) : (
            <AppText variant="display" accessibilityRole="header">
              Nada mais para hoje
            </AppText>
          )}
          <AppText color="textSecondary">{next ? summary : 'Descanse. Amanhã o quadro recomeça.'}</AppText>
        </>
      ) : null}
    </View>
  );

  if (!meds.length) {
    return (
      <Screen>
        {header}
        <EmptyState
          art={
            <FridgeChart
              title="Quadro de hoje"
              lines={[{ time: '08:00' }, { time: '14:00' }, { time: '22:00' }]}
              style={styles.emptyChart}
            />
          }
          title={`${owner?.name ? `${owner.name}, s` : 'S'}eu quadro está em branco`}
          text="Pegue a caixa do remédio que está mais perto. Cadastrar leva menos de 1 minuto.">
          <Button title="Escanear a caixa" icon={<Icon name="scan" size={20} color="onBrand" />} onPress={() => router.push('/cadastro/escanear')} />
          <Button title="Buscar pelo nome" icon={<Icon name="search" size={18} />} variant="secondary" onPress={() => router.push('/cadastro')} />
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
          <View style={styles.period} accessibilityRole="header">
            <Icon name={PERIOD_ICON[period]} size={16} color="textSecondary" />
            <AppText variant="eyebrow" color="textSecondary">
              {period}
            </AppText>
          </View>
          <View style={{ gap: Spacing.two }}>
            {items.map((dose) => (
              <DoseRow key={dose.key} dose={dose} past={dose.at < now} isNext={dose.key === next?.key} />
            ))}
          </View>
        </View>
      ))}
    </Screen>
  );
}

function DoseRow({ dose, past, isNext }: { dose: TodayDose; past: boolean; isNext: boolean }) {
  const theme = useTheme();
  const time = formatTime(dose.at);
  const who = profileLabel(dose.profile);
  const name = [dose.med.name, dose.med.strength].filter(Boolean).join(' ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${isNext ? 'Próxima dose, ' : ''}${time}, ${name}, ${who}, ${formatDose(dose.med.doseAmount, dose.med.unit)}`}
      onPress={() => router.push(`/remedio/${dose.med.id}`)}
      style={({ pressed }) => [
        styles.dose,
        {
          backgroundColor: theme.surface,
          borderColor: isNext ? theme.text : theme.border,
          borderWidth: isNext ? 1.5 : StyleSheet.hairlineWidth,
          opacity: past ? 0.55 : 1,
        },
        pressed && styles.pressed,
      ]}>
      <View style={styles.doseTime}>
        <Highlight active={isNext}>
          <AppText variant="time">{time}</AppText>
        </Highlight>
      </View>
      <View style={{ flex: 1 }}>
        <AppText variant="bodyStrong">{name}</AppText>
        <AppText variant="small" color="textSecondary">
          {who} · {formatDose(dose.med.doseAmount, dose.med.unit)}
        </AppText>
      </View>
      {/* A cor da pessoa vive no avatar — sem faixa colorida na lateral do cartão. */}
      <Avatar name={dose.profile?.name ?? '?'} color={dose.profile?.color ?? null} size={30} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { marginTop: Spacing.two, marginBottom: Spacing.three, gap: Spacing.one },
  headline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  period: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: Spacing.four, marginBottom: Spacing.two },
  dose: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    paddingVertical: 14,
    paddingHorizontal: Spacing.three,
    minHeight: 68,
    shadowColor: '#5A4630',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  pressed: { transform: [{ scale: 0.98 }] },
  doseTime: { width: 64 },
  emptyChart: { alignSelf: 'stretch', marginBottom: Spacing.four, marginHorizontal: Spacing.two },
});
