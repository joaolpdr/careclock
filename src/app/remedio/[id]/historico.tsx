import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useDoseRecords, useLateTolerance, useMedication, useNow, useProfiles } from '@/data/hooks';
import { addDays, parseLocalDate, toLocalDate } from '@/domain/dates';
import { doseState, type DoseState } from '@/domain/dose-state';
import { generateDoseTimes } from '@/domain/schedule';
import { doseOwner, toMedicationPlan } from '@/db/mappers';
import { historyEntries } from '@/domain/history';
import { useTheme } from '@/hooks/use-theme';
import { formatDayMonth, formatDose, formatTime } from '@/lib/format';
import { Icon, type IconName } from '@/ui/icon';
import { AppText, Highlight, Screen, ScreenTitle, Segmented } from '@/ui/primitives';
import { profileLabel } from '@/ui/profile-filter';

const WEEKDAY = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
type Range = '7' | '30';

const LOOK: Record<DoseState, { icon: IconName; label: string; color: 'brand' | 'danger' | 'warn' | 'textSecondary' }> = {
  TAKEN: { icon: 'check', label: 'Tomada', color: 'brand' },
  SKIPPED: { icon: 'skip', label: 'Pulada', color: 'textSecondary' },
  MISSED: { icon: 'alarm', label: 'Esquecida', color: 'danger' },
  LATE: { icon: 'alarm', label: 'Atrasada', color: 'danger' },
  DUE: { icon: 'alarm', label: 'Pendente', color: 'warn' },
  SNOOZED: { icon: 'alarm', label: 'Adiada', color: 'warn' },
  UPCOMING: { icon: 'clock', label: 'A seguir', color: 'textSecondary' },
};

/** T32 — Histórico de doses de um remédio: previsto, real, status e quem registrou (US-19). */
export default function HistoryScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const medicationId = Number(id);
  const med = useMedication(medicationId);
  const profiles = useProfiles();
  const tolerance = useLateTolerance();
  const now = useNow(60_000);
  const [range, setRange] = useState<Range>('7');

  const dayKey = toLocalDate(now);
  const [from, to] = useMemo(() => {
    const today = parseLocalDate(dayKey);
    return [addDays(today, -(Number(range) - 1)), addDays(today, 1)];
  }, [dayKey, range]);
  const logs = useDoseRecords(from, to, medicationId);

  const days = useMemo(() => {
    if (!med) return [];
    // Até agora, mais as doses de hoje que já foram registradas adiantado (tomada cedo ou pulada).
    // Registros de antes de uma mudança de horário entram também, no horário em que estavam previstos.
    const entries = historyEntries(generateDoseTimes(toMedicationPlan(med), from, to), logs, doseOwner(med))
      .map(({ at, record: log }) => ({ at, log, state: doseState(at, log, now, tolerance).state }))
      .filter((e) => e.at <= now || e.log)
      .reverse();
    const byDay = new Map<string, typeof entries>();
    for (const e of entries) {
      const key = toLocalDate(e.at);
      byDay.set(key, [...(byDay.get(key) ?? []), e]);
    }
    return [...byDay.entries()];
  }, [med, logs, from, to, now, tolerance]);

  if (!med) return null;
  const all = days.flatMap(([, e]) => e);
  const taken = all.filter((e) => e.state === 'TAKEN').length;
  const owner = profiles.find((p) => p.isOwner);
  const profile = profiles.find((p) => p.id === med.profileId);

  const dayLabel = (key: string) => {
    const date = parseLocalDate(key);
    const base = `${WEEKDAY[date.getDay()]}, ${formatDayMonth(key)}`;
    if (key === dayKey) return 'Hoje';
    if (key === toLocalDate(addDays(parseLocalDate(dayKey), -1))) return `Ontem · ${base}`;
    return base;
  };
  const byWhom = (profileId: number | null | undefined) => {
    if (!profileId) return '';
    const p = profiles.find((x) => x.id === profileId);
    return p ? ` · por ${p.id === owner?.id ? 'você' : p.name}` : '';
  };

  return (
    <Screen edges={['left', 'right']}>
      <ScreenTitle
        eyebrow="Histórico"
        title={[med.name, med.strength].filter(Boolean).join(' ')}
        subtitle={`${profileLabel(profile)} · ${formatDose(med.doseAmount, med.unit)}`}
      />

      <View style={{ marginTop: Spacing.three }}>
        <Segmented
          accessibilityLabel="Período"
          value={range}
          onChange={setRange}
          options={[
            { value: '7', label: '7 dias' },
            { value: '30', label: '30 dias' },
          ]}
        />
      </View>

      {all.length ? (
        <View
          style={styles.summary}
          accessible
          accessibilityLabel={`${taken} de ${all.length} dose${all.length === 1 ? '' : 's'} tomada${all.length === 1 ? '' : 's'} no período`}>
          <Highlight>
            <AppText variant="heading">
              {taken} de {all.length}
            </AppText>
          </Highlight>
          <AppText color="textSecondary">
            dose{all.length === 1 ? '' : 's'} tomada{all.length === 1 ? '' : 's'} no período
          </AppText>
        </View>
      ) : (
        <AppText color="textSecondary" style={{ marginTop: Spacing.four }}>
          Ainda não houve nenhuma dose prevista neste período.
        </AppText>
      )}

      {days.map(([key, entries]) => (
        <View key={key}>
          <AppText variant="eyebrow" color="textSecondary" style={styles.day} accessibilityRole="header">
            {dayLabel(key)}
          </AppText>
          <View style={[styles.list, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            {entries.map((e, i) => {
              const look = LOOK[e.state];
              const real = e.state === 'TAKEN' && e.log?.takenAt ? ` às ${formatTime(e.log.takenAt)}` : '';
              const note = e.state === 'SKIPPED' && e.log?.note ? ` · “${e.log.note}”` : '';
              const nobody = e.state === 'MISSED' ? ' · ninguém registrou' : '';
              return (
                <Pressable
                  key={e.at.getTime()}
                  accessibilityRole="button"
                  accessibilityHint="Abre as opções da dose"
                  onPress={() => router.push({ pathname: '/dose', params: { med: String(med.id), at: String(e.at.getTime()) } })}
                  style={({ pressed }) => [
                    styles.row,
                    i < entries.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
                    pressed && { opacity: 0.8 },
                  ]}>
                  {/* Estado em texto neutro; a cor fica só no ícone pequeno, para a lista não virar um mar de vermelho. */}
                  <Icon name={look.icon} size={14} color={look.color} />
                  <View style={{ flex: 1 }}>
                    <AppText variant="bodyStrong">
                      {look.label}
                      {real}
                    </AppText>
                    <AppText variant="small" color="textSecondary">
                      Prevista {formatTime(e.at)}
                      {nobody}
                      {byWhom(e.log?.recordedByProfileId)}
                      {note}
                    </AppText>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: Spacing.two, marginTop: Spacing.three },
  day: { marginTop: Spacing.four, marginBottom: Spacing.two },
  list: { borderRadius: Radius.md, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: Spacing.three },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 10 },
});
