import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Radius, Spacing } from '@/constants/theme';
import { skipDose, snoozeDose, takeDose, undoDose } from '@/data/dose-actions';
import { useDoseRecords, useLateTolerance, useMedication, useNow, useProfiles } from '@/data/hooks';
import { doseOwner } from '@/db/mappers';
import { addDays } from '@/domain/dates';
import { isSameDose } from '@/domain/dose-identity';
import { doseState, isOpen, type DoseState } from '@/domain/dose-state';
import { useTheme } from '@/hooks/use-theme';
import { formatDose, formatDuration, formatTime, parseTimeInput } from '@/lib/format';
import { selectionTick, successBuzz } from '@/lib/haptics';
import { Icon, type IconName } from '@/ui/icon';
import { AppText, Button, Chip, ChipGroup, TextField } from '@/ui/primitives';
import { profileLabel } from '@/ui/profile-filter';

const SKIP_REASONS = ['Esqueci', 'Passei mal', 'Médico mandou', 'Acabou o remédio', 'Outro'];
const SNOOZE_OPTIONS = [
  { label: '15 min', minutes: 15 },
  { label: '1 h', minutes: 60 },
];

type Mode = 'main' | 'otherTime' | 'skip';

/** T29 / T30 — Ações da dose: tomei, tomei em outro horário, adiar, pular com motivo, desfazer (US-17, US-20). */
export default function DoseSheet() {
  const theme = useTheme();
  const params = useLocalSearchParams<{ med: string; at: string; modo?: string }>();
  const medicationId = Number(params.med);
  const scheduledAt = useMemo(() => new Date(Number(params.at)), [params.at]);
  const [from, to] = useMemo(() => [addDays(scheduledAt, -1), addDays(scheduledAt, 1)], [scheduledAt]);

  const med = useMedication(medicationId);
  const profiles = useProfiles();
  const records = useDoseRecords(from, to, medicationId);
  const log = med ? records.find((r) => isSameDose(r, doseOwner(med), scheduledAt)) : undefined;
  const tolerance = useLateTolerance();
  const now = useNow();

  const [mode, setMode] = useState<Mode>(params.modo === 'pular' ? 'skip' : 'main');
  const [reason, setReason] = useState<string | null>(null);
  const [otherTime, setOtherTime] = useState('');
  const [timeError, setTimeError] = useState<string | null>(null);

  if (!med) return null;
  const profile = profiles.find((p) => p.id === med.profileId);
  const name = [med.name, med.strength].filter(Boolean).join(' ');
  const info = doseState(scheduledAt, log, now, tolerance);
  const planned = formatTime(scheduledAt);
  const author = log?.recordedByProfileId ? profiles.find((p) => p.id === log.recordedByProfileId) : undefined;
  const by = author ? (author.isOwner ? 'por você' : `por ${author.name}`) : '';

  const statusByState: Record<DoseState, { icon: IconName; text: string; tone: 'danger' | 'brand' | 'textSecondary' | 'warn' }> = {
    UPCOMING: { icon: 'alarm', text: `Prevista para as ${planned}`, tone: 'textSecondary' },
    DUE: { icon: 'alarm', text: `Está na hora · prevista ${planned}`, tone: 'brand' },
    LATE: { icon: 'alarm', text: `Atrasada há ${formatDuration(info.minutesPastDue)} · prevista ${planned}`, tone: 'danger' },
    MISSED: { icon: 'alarm', text: `Ninguém registrou · prevista ${planned}`, tone: 'danger' },
    SNOOZED: { icon: 'alarm', text: `Adiada até ${formatTime(info.dueAt)} · prevista ${planned}`, tone: 'warn' },
    TAKEN: { icon: 'check', text: `Tomada às ${log?.takenAt ? formatTime(log.takenAt) : planned} ${by}`.trim(), tone: 'brand' },
    SKIPPED: { icon: 'skip', text: `Pulada${log?.note ? ` · “${log.note}”` : ''} ${by}`.trim(), tone: 'textSecondary' },
  };
  const status = statusByState[info.state];

  const done = () => router.back();
  const take = (at: Date) => {
    takeDose(medicationId, scheduledAt, at);
    successBuzz();
    done();
  };

  const registerOtherTime = () => {
    const hhmm = parseTimeInput(otherTime);
    if (!hhmm) return setTimeError('Use o formato 07:30');
    const [h, m] = hhmm.split(':').map(Number);
    const at = new Date(scheduledAt.getFullYear(), scheduledAt.getMonth(), scheduledAt.getDate(), h, m);
    if (at > now) return setTimeError('Esse horário ainda não chegou');
    take(at);
  };

  return (
    <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: theme.background }]}>
      <View style={styles.status}>
        <Icon name={status.icon} size={15} color={status.tone} />
        <AppText variant="smallStrong" color={status.tone} style={{ flex: 1 }}>
          {status.text}
        </AppText>
      </View>
      <AppText variant="title" accessibilityRole="header">
        {name}
      </AppText>
      <AppText color="textSecondary">
        {profileLabel(profile)} · {formatDose(med.doseAmount, med.unit)}
      </AppText>

      {!isOpen(info.state) && info.state !== 'MISSED' ? (
        <View style={styles.actions}>
          <Button
            title="Desfazer registro"
            variant="secondary"
            onPress={() => {
              undoDose(medicationId, scheduledAt);
              selectionTick();
              done();
            }}
          />
          <AppText variant="small" color="textSecondary" style={styles.center}>
            {info.state === 'TAKEN' ? 'A quantidade volta para o estoque.' : 'A dose volta a ficar pendente.'}
          </AppText>
          <Button title="Fechar" variant="ghost" onPress={done} />
        </View>
      ) : mode === 'skip' ? (
        <View style={styles.actions}>
          <AppText variant="subheading">Por que pular? (opcional)</AppText>
          <AppText variant="small" color="textSecondary">
            Fica no histórico, para você ou o médico conferirem.
          </AppText>
          <ChipGroup>
            {SKIP_REASONS.map((r) => (
              <Chip key={r} label={r} selected={reason === r} onPress={() => setReason((cur) => (cur === r ? null : r))} />
            ))}
          </ChipGroup>
          <Button
            title="Pular esta dose"
            variant="danger"
            style={{ marginTop: Spacing.two }}
            onPress={() => {
              skipDose(medicationId, scheduledAt, reason);
              done();
            }}
          />
          <Button title="Voltar" variant="ghost" onPress={() => setMode('main')} />
        </View>
      ) : (
        <View style={styles.actions}>
          <Button title="Tomei agora" icon={<Icon name="check" size={18} color="onBrand" />} onPress={() => take(new Date())} />
          <AppText variant="small" color="textSecondary" style={styles.center}>
            Registra às {formatTime(now)} e desconta do estoque
          </AppText>

          {mode === 'otherTime' ? (
            <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <AppText variant="smallStrong">A que horas foi dada?</AppText>
              <TextField
                value={otherTime}
                onChangeText={(v) => {
                  setOtherTime(v);
                  setTimeError(null);
                }}
                placeholder="07:30"
                keyboardType="numbers-and-punctuation"
                autoFocus
                maxLength={5}
                error={timeError}
                accessibilityLabel="Horário em que a dose foi dada"
                onSubmitEditing={registerOtherTime}
              />
              <Button title="Registrar" compact onPress={registerOtherTime} />
            </View>
          ) : (
            <SheetRow icon="clock" title="Tomei em outro horário" onPress={() => setMode('otherTime')} />
          )}

          <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <View style={styles.rowHead}>
              <Icon name="alarm" size={18} color="text" />
              <AppText variant="bodyStrong" style={{ flex: 1 }}>
                Adiar
              </AppText>
              <AppText variant="small" color="textSecondary">
                Lembrar de novo em
              </AppText>
            </View>
            <View style={{ flexDirection: 'row', gap: Spacing.two }}>
              {SNOOZE_OPTIONS.map((o) => (
                <Button
                  key={o.minutes}
                  title={o.label}
                  variant="secondary"
                  compact
                  style={{ flex: 1 }}
                  onPress={() => {
                    snoozeDose(medicationId, scheduledAt, o.minutes);
                    done();
                  }}
                />
              ))}
            </View>
          </View>

          <SheetRow icon="skip" title="Pular esta dose" danger onPress={() => setMode('skip')} />
        </View>
      )}
    </SafeAreaView>
  );
}

function SheetRow({ icon, title, onPress, danger }: { icon: IconName; title: string; onPress: () => void; danger?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.panel,
        styles.rowHead,
        { backgroundColor: theme.surface, borderColor: theme.border },
        pressed && { transform: [{ scale: 0.98 }] },
      ]}>
      <Icon name={icon} size={18} color={danger ? 'danger' : 'text'} />
      <AppText variant="bodyStrong" color={danger ? 'danger' : 'text'} style={{ flex: 1 }}>
        {title}
      </AppText>
      <Icon name="chevron" size={13} color="textSecondary" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: Spacing.four - 4, paddingTop: Spacing.four, paddingBottom: Spacing.two },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: Spacing.one },
  actions: { gap: Spacing.two, marginTop: Spacing.four },
  center: { textAlign: 'center', marginBottom: Spacing.one },
  panel: {
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    padding: Spacing.three,
  },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
