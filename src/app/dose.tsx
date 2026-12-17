import { eq } from 'drizzle-orm';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Spacing } from '@/constants/theme';
import { chooseTakenAt, skipDose, snoozeDose, takeDose, undoDose, type RecordResult } from '@/data/dose-actions';
import { useDoseRecords, useLateTolerance, useNow, useProfiles } from '@/data/hooks';
import { db } from '@/db/client';
import { doseOwner } from '@/db/mappers';
import { medications } from '@/db/schema';
import { addDays } from '@/domain/dates';
import { isSameDose } from '@/domain/dose-identity';
import { doseState, isOpen, type DoseState } from '@/domain/dose-state';
import { useTheme } from '@/hooks/use-theme';
import { formatDose, formatDuration, formatTime } from '@/lib/format';
import { selectionTick, successBuzz } from '@/lib/haptics';
import { Icon, type IconName } from '@/ui/icon';
import { AppText, Button, Card, Chip, ChipGroup, ScreenTitle } from '@/ui/primitives';
import { profileLabel } from '@/ui/profile-filter';
import { TimeField } from '@/ui/time-picker';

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

  // Consulta própria para saber quando terminou de carregar: sem isso, "remédio excluído" piscaria na abertura.
  const medQuery = useLiveQuery(db.select().from(medications).where(eq(medications.id, medicationId)), [medicationId]);
  const med = medQuery.data[0];
  const profiles = useProfiles();
  const records = useDoseRecords(from, to, medicationId);
  const log = med ? records.find((r) => isSameDose(r, doseOwner(med), scheduledAt)) : undefined;
  const tolerance = useLateTolerance();
  const now = useNow();

  const [mode, setMode] = useState<Mode>(params.modo === 'pular' ? 'skip' : 'main');
  const [reason, setReason] = useState<string | null>(null);
  const [otherTime, setOtherTime] = useState('');
  const [timeError, setTimeError] = useState<string | null>(null);

  const done = () => router.back();

  if (!med) {
    if (!medQuery.updatedAt) return null;
    // Notificação antiga de um remédio que foi excluído (B11).
    return (
      <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: theme.background }]}>
        <ScreenTitle
          title="Esse remédio não existe mais"
          subtitle="Ele foi excluído depois que este lembrete foi criado. Não há nada para registrar."
        />
        <View style={styles.actions}>
          <Button title="Fechar" variant="secondary" onPress={done} />
        </View>
      </SafeAreaView>
    );
  }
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
    // Vermelho só para a atrasada de hoje; a que ficou sem registro (dia anterior) é aviso (docs/DESIGN.md §4).
    MISSED: { icon: 'alarm', text: `Ninguém registrou · prevista ${planned}`, tone: 'warn' },
    SNOOZED: { icon: 'alarm', text: `Adiada até ${formatTime(info.dueAt)} · prevista ${planned}`, tone: 'warn' },
    TAKEN: { icon: 'check', text: `Tomada às ${log?.takenAt ? formatTime(log.takenAt) : planned} ${by}`.trim(), tone: 'brand' },
    SKIPPED: { icon: 'skip', text: `Pulada${log?.note ? ` · “${log.note}”` : ''} ${by}`.trim(), tone: 'textSecondary' },
  };
  const status = statusByState[info.state];

  // Alguém registrou no instante do toque (outro celular, pela sincronização): nada é gravado por cima.
  // A folha se atualiza sozinha e passa a mostrar quem registrou e quando (A1).
  const after = (result: RecordResult) => {
    if (result === 'alreadyRecorded') {
      Alert.alert('Esta dose já foi registrada', 'Confira na tela quem registrou e a que horas.');
      return false;
    }
    return true;
  };
  const take = (at: Date) => {
    if (!after(takeDose(medicationId, scheduledAt, at))) return;
    successBuzz();
    done();
  };

  const registerOtherTime = () => {
    const [h, m] = otherTime.split(':').map(Number);
    const at = chooseTakenAt(scheduledAt, h, m, new Date());
    if (!at) return setTimeError('Esse horário ainda não chegou');
    take(at);
  };

  const undo = () => {
    undoDose(medicationId, scheduledAt);
    selectionTick();
    done();
  };
  // Apagar o registro de outra pessoa nunca acontece num toque só.
  const confirmUndo = () => {
    if (author?.isOwner) return undo();
    const who = author ? author.name : 'outra pessoa';
    Alert.alert(
      'Desfazer o registro de outra pessoa?',
      `Esta dose foi registrada por ${who}${log?.recordedAt ? ` às ${formatTime(log.recordedAt)}` : ''}. Desfaça só se tiver certeza de que está errado.`,
      [
        { text: 'Manter', style: 'cancel' },
        { text: 'Desfazer', style: 'destructive', onPress: undo },
      ],
    );
  };

  return (
    <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: theme.background }]}>
      <ScreenTitle
        eyebrow={
          <View style={styles.status}>
            <Icon name={status.icon} size={15} color={status.tone} />
            <AppText variant="smallStrong" color={status.tone} style={{ flex: 1 }}>
              {status.text}
            </AppText>
          </View>
        }
        title={name}
        subtitle={`${profileLabel(profile)} · ${formatDose(med.doseAmount, med.unit)}`}
      />

      {!isOpen(info.state) && info.state !== 'MISSED' ? (
        <View style={styles.actions}>
          <Button
            title="Desfazer registro"
            variant="secondary"
            onPress={confirmUndo}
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
            variant="secondary"
            icon={<Icon name="skip" size={18} color="text" />}
            style={{ marginTop: Spacing.two }}
            onPress={() => {
              if (after(skipDose(medicationId, scheduledAt, reason))) done();
            }}
          />
          <Button title="Voltar" variant="ghost" onPress={() => setMode('main')} />
        </View>
      ) : (
        <View style={styles.actions}>
          <Button title="Tomei agora" icon={<Icon name="check" size={18} color="onBrand" />} onPress={() => take(new Date())} />
          <AppText variant="small" color="textSecondary" style={styles.center}>
            {info.state === 'UPCOMING'
              ? `Ainda não deu a hora: registra às ${formatTime(now)}, antes do previsto (${planned}), e desconta do estoque`
              : `Registra às ${formatTime(now)} e desconta do estoque`}
          </AppText>

          {mode === 'otherTime' ? (
            <Card style={styles.panel}>
              <AppText variant="smallStrong">A que horas foi dada?</AppText>
              <TimeField
                value={otherTime}
                onChange={(v) => {
                  setOtherTime(v);
                  setTimeError(null);
                }}
                accessibilityLabel="Horário em que a dose foi dada"
              />
              {timeError ? (
                <AppText variant="small" color="danger" accessibilityLiveRegion="polite">
                  {timeError}
                </AppText>
              ) : null}
              <Button title={`Registrar às ${otherTime}`} variant="secondary" compact onPress={registerOtherTime} />
            </Card>
          ) : (
            <SheetRow
              icon="clock"
              title="Tomei em outro horário"
              onPress={() => {
                setOtherTime(formatTime(new Date()));
                setMode('otherTime');
              }}
            />
          )}

          <Card style={styles.panel}>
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
          </Card>

          <SheetRow icon="skip" title="Pular esta dose" onPress={() => setMode('skip')} />
        </View>
      )}
    </SafeAreaView>
  );
}

/** Linha de opção da folha: cartão padrão inteiro tocável, texto neutro (pular não é risco, não leva vermelho). */
function SheetRow({ icon, title, onPress }: { icon: IconName; title: string; onPress: () => void }) {
  return (
    <Card onPress={onPress} accessibilityLabel={title} style={styles.rowHead}>
      <Icon name={icon} size={18} color="text" />
      <AppText variant="bodyStrong" style={{ flex: 1 }}>
        {title}
      </AppText>
      <Icon name="chevron" size={13} color="textSecondary" />
    </Card>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: Spacing.four - 4, paddingTop: Spacing.three, paddingBottom: Spacing.two },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actions: { gap: Spacing.two, marginTop: Spacing.three },
  center: { textAlign: 'center', marginBottom: Spacing.one },
  panel: { gap: 12 },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
});
