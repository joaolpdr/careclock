import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { takeDose } from '@/data/dose-actions';
import { useActiveMedications, useDoseRecords, useLateTolerance, useNow, useOnboardingState, useProfiles } from '@/data/hooks';
import { dosesForDay, periodOf, type DayPeriod, type TodayDose } from '@/data/medication-view';
import { countBeyondToday } from '@/data/alerts';
import { useAlerts } from '@/data/use-alerts';
import { addDays, parseLocalDate, toLocalDate } from '@/domain/dates';
import { doseState, summarizeDay, type DoseState, type DoseStateInfo } from '@/domain/dose-state';
import type { DoseRecord } from '@/data/dose-records';
import { doseOwner } from '@/db/mappers';
import { indexDoses } from '@/domain/dose-identity';
import { useTheme } from '@/hooks/use-theme';
import { formatDose, formatDuration, formatLongDate, formatTime } from '@/lib/format';
import { successBuzz } from '@/lib/haptics';
import { useReminderHealth } from '@/notifications/reminders';
import { AlertEntry } from '@/ui/alert-entry';
import { RemindersOffBanner } from '@/ui/reminders-off-banner';
import { FridgeChart } from '@/ui/fridge-chart';
import { Icon, type IconName } from '@/ui/icon';
import { ProfileFilter, profileLabel, type ProfileFilterValue } from '@/ui/profile-filter';
import { AppText, Avatar, Button, EmptyState, Highlight, Notice, Screen, ScreenTitle } from '@/ui/primitives';

const PERIOD_ICON: Record<DayPeriod, IconName> = { Madrugada: 'night', Manhã: 'dawn', Tarde: 'morning', Noite: 'night' };

/** T1 / T19 — Hoje: doses do dia com o que já foi feito (US-14, US-17, US-18) ou o estado vazio do 1º uso. */
export default function TodayScreen() {
  const now = useNow();
  const dayKey = toLocalDate(now);
  const { owner } = useOnboardingState();
  const profiles = useProfiles();
  const meds = useActiveMedications();
  const tolerance = useLateTolerance();
  const alertCount = countBeyondToday(useAlerts(now));
  const [filter, setFilter] = useState<ProfileFilterValue>('all');
  const reminderHealth = useReminderHealth();

  const [dayStart, dayEnd] = useMemo(() => {
    const start = parseLocalDate(dayKey);
    return [start, addDays(start, 1)];
  }, [dayKey]);
  const logs = useDoseRecords(dayStart, dayEnd);

  const profilesById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const doses = useMemo(() => {
    const findRecord = indexDoses(logs);
    return dosesForDay(meds, profilesById, dayStart)
      .filter((d) => filter === 'all' || d.med.profileId === filter)
      .map((d) => {
        const log = findRecord(doseOwner(d.med), d.at);
        return { ...d, log, info: doseState(d.at, log, now, tolerance) };
      });
  }, [meds, profilesById, dayStart, logs, filter, now, tolerance]);

  // O título responde à pergunta de quem abre o app: "o que tenho que fazer agora?".
  const next = doses
    .filter((d) => d.info.state === 'UPCOMING' || d.info.state === 'DUE' || d.info.state === 'SNOOZED')
    .sort((a, b) => a.info.dueAt.getTime() - b.info.dueAt.getTime())[0];
  const day = summarizeDay(doses.map((d) => d.info.state));

  // Um título só (ScreenTitle): a data como eyebrow, a próxima dose em letra grande com o marca-texto.
  const headline = !meds.length ? null : next ? (
    <View style={styles.headline} accessible accessibilityRole="header" accessibilityLabel={`Próxima dose às ${formatTime(next.info.dueAt)}`}>
      <AppText variant="display">Próxima às </AppText>
      <Highlight>
        <AppText variant="display" style={{ fontVariant: ['tabular-nums'] }}>
          {formatTime(next.info.dueAt)}
        </AppText>
      </Highlight>
    </View>
  ) : (
    <AppText variant="display" accessibilityRole="header">
      {day.late ? `${day.late} dose${day.late === 1 ? '' : 's'} atrasada${day.late === 1 ? '' : 's'}` : 'Tudo certo por hoje'}
    </AppText>
  );

  const header = (
    <ScreenTitle
      eyebrow={formatLongDate(now)}
      title={headline}
      subtitle={
        meds.length ? (
          <View style={{ gap: Spacing.one }}>
            <View style={styles.summary}>
              <AppText color="textSecondary">
                {day.total ? `${day.taken} de ${day.total} dose${day.total === 1 ? '' : 's'} tomada${day.total === 1 ? '' : 's'}` : 'Nenhuma dose hoje'}
              </AppText>
              {day.late && next ? (
                <AppText variant="bodyStrong" color="danger">
                  · {day.late} atrasada{day.late === 1 ? '' : 's'}
                </AppText>
              ) : null}
            </View>
            <DayTicks states={doses.map((d) => d.info.state)} />
          </View>
        ) : undefined
      }
    />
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

  const groups = new Map<DayPeriod, DoseItem[]>();
  for (const dose of doses) {
    const period = periodOf(dose.at);
    groups.set(period, [...(groups.get(period) ?? []), dose]);
  }

  return (
    <Screen>
      {header}
      <View style={{ marginBottom: Spacing.three, gap: Spacing.two }}>
        <AlertEntry count={alertCount} />
        <RemindersOffBanner />
        {reminderHealth.failed > 0 ? (
          <Notice
            icon="alarm"
            tone="warn"
            title={`${reminderHealth.failed} lembrete${reminderHealth.failed === 1 ? '' : 's'} não ${reminderHealth.failed === 1 ? 'foi agendado' : 'foram agendados'}`}
            text="O celular recusou. O CareClock tenta de novo sozinho; até lá, confira os horários aqui."
          />
        ) : null}
      </View>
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
              <DoseRow key={dose.key} dose={dose} isNext={dose.key === next?.key} now={now} />
            ))}
          </View>
        </View>
      ))}
    </Screen>
  );
}

type DoseItem = TodayDose & { log: DoseRecord | undefined; info: DoseStateInfo };

/** Tracinhos do dia, como riscos no quadro: verde = tomada, vermelho = atrasada. */
function DayTicks({ states }: { states: DoseState[] }) {
  const theme = useTheme();
  if (states.length < 2) return null;
  const color = (s: DoseState) =>
    s === 'TAKEN' ? theme.brand : s === 'LATE' || s === 'MISSED' ? theme.danger : s === 'SKIPPED' ? theme.textSecondary : theme.backgroundSelected;
  return (
    <View style={styles.ticks} accessible={false} importantForAccessibility="no-hide-descendants">
      {states.map((s, i) => (
        <View key={i} style={[styles.tick, { backgroundColor: color(s) }]} />
      ))}
    </View>
  );
}

function DoseRow({ dose, isNext, now }: { dose: DoseItem; isNext: boolean; now: Date }) {
  const theme = useTheme();
  const time = formatTime(dose.at);
  const who = profileLabel(dose.profile);
  const name = [dose.med.name, dose.med.strength].filter(Boolean).join(' ');
  const { state, minutesPastDue, dueAt } = dose.info;
  const resolved = state === 'TAKEN' || state === 'SKIPPED';

  const statusLine =
    state === 'LATE'
      ? { text: `Atrasada há ${formatDuration(minutesPastDue)}`, color: 'danger' as const }
      : state === 'SNOOZED'
        ? { text: `Adiada para ${formatTime(dueAt)}`, color: 'warn' as const }
        : state === 'TAKEN'
          ? { text: `Tomada às ${dose.log?.takenAt ? formatTime(dose.log.takenAt) : time}`, color: 'brand' as const }
          : state === 'SKIPPED'
            ? { text: 'Pulada', color: 'textSecondary' as const }
            : null;

  const openSheet = () =>
    router.push({ pathname: '/dose', params: { med: String(dose.med.id), at: String(dose.at.getTime()) } });
  // "Tomei" de um toque só quando a hora prevista já chegou (A7). Antes disso, abre a folha,
  // que mostra o horário previsto e ainda permite registrar adiantado.
  const quickTake = dose.at.getTime() <= now.getTime();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${isNext ? 'Próxima dose, ' : ''}${time}, ${name}, ${who}, ${formatDose(dose.med.doseAmount, dose.med.unit)}${statusLine ? `, ${statusLine.text}` : ''}`}
      accessibilityHint="Abre as opções da dose"
      onPress={openSheet}
      style={({ pressed }) => [
        styles.dose,
        // Cartão padrão (papel, borda fina): o destaque da próxima dose vem do marca-texto e do botão, não da borda.
        { backgroundColor: theme.surface, borderColor: theme.border, opacity: resolved ? 0.62 : 1 },
        pressed && styles.pressed,
      ]}>
      <View style={styles.doseTime}>
        <Highlight active={isNext}>
          <AppText variant="time" style={state === 'SKIPPED' ? styles.struck : undefined}>
            {time}
          </AppText>
        </Highlight>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="bodyStrong">{name}</AppText>
        <View style={styles.who}>
          {/* A cor da pessoa vive no avatar — sem faixa colorida na lateral do cartão. */}
          <Avatar name={dose.profile?.name ?? '?'} color={dose.profile?.color ?? null} size={20} />
          <AppText variant="small" color="textSecondary" style={{ flexShrink: 1 }}>
            {who} · {formatDose(dose.med.doseAmount, dose.med.unit)}
          </AppText>
        </View>
        {statusLine ? (
          <AppText variant="smallStrong" color={statusLine.color}>
            {statusLine.text}
          </AppText>
        ) : null}
      </View>
      {state === 'TAKEN' ? (
        <View style={[styles.done, { backgroundColor: theme.brand }]}>
          <Icon name="check" size={16} color="onBrand" />
        </View>
      ) : state === 'SKIPPED' ? (
        <Icon name="skip" size={18} color="textSecondary" />
      ) : (
        <Button
          title="Tomei"
          compact
          // Já é hora (ou passou): "Tomei" é a ação principal, verde cheio. Antes da hora, fica discreto.
          variant={quickTake && state !== 'SNOOZED' ? 'primary' : 'secondary'}
          accessibilityLabel={quickTake ? `Tomei ${name}` : `Registrar ${name} antes do horário`}
          accessibilityHint={quickTake ? undefined : 'Abre as opções da dose'}
          onPress={() => {
            // Se outra pessoa registrou agora há pouco, não grava por cima: a folha mostra quem foi (A1).
            if (!quickTake || takeDose(dose.med.id, dose.at) === 'alreadyRecorded') return openSheet();
            successBuzz();
          }}
        />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  headline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  ticks: { flexDirection: 'row', gap: 4, marginTop: Spacing.two },
  tick: { flex: 1, maxWidth: 28, height: 6, borderRadius: 3 },
  period: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: Spacing.four, marginBottom: Spacing.two },
  dose: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    paddingVertical: 14,
    paddingLeft: Spacing.three,
    paddingRight: 12,
    minHeight: 72,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 1,
    shadowColor: '#5A4630',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  pressed: { transform: [{ scale: 0.98 }] },
  doseTime: { width: 64 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  struck: { textDecorationLine: 'line-through' },
  done: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginRight: 6 },
  emptyChart: { alignSelf: 'stretch', marginBottom: Spacing.four, marginHorizontal: Spacing.two },
});
