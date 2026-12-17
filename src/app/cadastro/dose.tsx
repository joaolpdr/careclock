import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useProfiles } from '@/data/hooks';
import { useMedicationDraft } from '@/data/medication-draft';
import { firstDoseAt } from '@/domain/first-dose';
import { generateDoseTimes } from '@/domain/schedule';
import type { DosageUnit } from '@/domain/types';
import { useTheme } from '@/hooks/use-theme';
import { formatDose, formatTime } from '@/lib/format';
import { RegistrationHeader } from '@/ui/registration-header';
import { AppText, Button, Card, Chip, ChipGroup, Field, Screen, Segmented, Stepper, TextField } from '@/ui/primitives';
import { AddTimeButton, TimeField, TimePills } from '@/ui/time-picker';

const STEP: Record<DosageUnit, number> = { comprimido: 0.5, capsula: 1, ml: 0.5, gota: 1, unidade: 1, aplicacao: 1 };
const QUICK_TIMES = ['06:00', '08:00', '12:00', '14:00', '18:00', '20:00', '22:00'];
const INTERVALS = [4, 6, 8, 12, 24];

/** T10 — Passo 2: quanto e quando (US-08, US-10). */
export default function DoseScreen() {
  const theme = useTheme();
  const { draft, update } = useMedicationDraft();
  const profile = useProfiles().find((p) => p.id === draft.profileId);

  const step = STEP[draft.unit];
  const addTime = (time: string) => {
    if (!draft.times.includes(time)) update({ times: [...draft.times, time].sort() });
  };

  const schedule =
    draft.scheduleKind === 'FIXED_TIMES'
      ? ({ kind: 'FIXED_TIMES', times: draft.times } as const)
      : ({ kind: 'INTERVAL', intervalHours: draft.intervalHours } as const);
  const now = new Date();
  const valid = draft.scheduleKind === 'INTERVAL' || draft.times.length > 0;
  const first = valid ? firstDoseAt(schedule, now, draft.firstDoseTime) : null;
  const intervalPreview =
    draft.scheduleKind === 'INTERVAL' && first
      ? generateDoseTimes(
          { startsAt: first, treatmentType: 'CONTINUOUS', schedule, doseAmount: 1 },
          first,
          new Date(first.getTime() + 24 * 3600 * 1000),
        )
          .map(formatTime)
          .sort()
      : [];
  const firstLabel = first
    ? `${first.toDateString() === now.toDateString() ? 'hoje' : 'amanhã'} às ${formatTime(first)}`
    : '';

  return (
    <Screen
      edges={['left', 'right', 'bottom']}
      footer={
        <>
          {valid ? null : (
            <AppText variant="small" color="textSecondary" style={{ textAlign: 'center' }}>
              Escolha pelo menos um horário para continuar.
            </AppText>
          )}
          <Button title="Continuar" disabled={!valid} onPress={() => router.push('/cadastro/receita')} />
        </>
      }>
      <RegistrationHeader
        step={2}
        title="Quanto e quando?"
        eyebrow={`${[draft.name, draft.strength].filter(Boolean).join(' ')}${profile ? ` para ${profile.isOwner ? 'você' : profile.name}` : ''}`}
      />

      <Field label="Quantidade por dose">
        <Stepper
          label={formatDose(draft.doseAmount, draft.unit)}
          accessibilityLabel="Quantidade por dose"
          onDecrement={() => update({ doseAmount: Math.max(step, draft.doseAmount - step) })}
          onIncrement={() => update({ doseAmount: draft.doseAmount + step })}
        />
      </Field>

      <Field label="Frequência">
        <Segmented
          accessibilityLabel="Frequência"
          value={draft.scheduleKind}
          onChange={(scheduleKind) => update({ scheduleKind })}
          options={[
            { value: 'FIXED_TIMES', label: 'Horários fixos' },
            { value: 'INTERVAL', label: 'A cada X horas' },
          ]}
        />
      </Field>

      {draft.scheduleKind === 'FIXED_TIMES' ? (
        <View style={{ marginTop: 12 }}>
          {draft.times.length ? (
            <TimePills times={draft.times} onRemove={(t) => update({ times: draft.times.filter((x) => x !== t) })} />
          ) : (
            <AppText color="textSecondary">Nenhum horário ainda. Toque em um abaixo.</AppText>
          )}
          <AppText variant="smallStrong" style={{ marginTop: Spacing.three, marginBottom: Spacing.two }}>
            Adicionar horário
          </AppText>
          <ChipGroup>
            {QUICK_TIMES.filter((t) => !draft.times.includes(t)).map((t) => (
              <Chip key={t} label={t} onPress={() => addTime(t)} />
            ))}
          </ChipGroup>
          <AddTimeButton onAdd={addTime} />
        </View>
      ) : (
        <View style={{ marginTop: 12 }}>
          <AppText variant="smallStrong" style={{ marginBottom: Spacing.two }}>
            A cada
          </AppText>
          <ChipGroup>
            {INTERVALS.map((h) => (
              <Chip key={h} label={`${h} horas`} selected={draft.intervalHours === h} onPress={() => update({ intervalHours: h })} />
            ))}
          </ChipGroup>
          <Field label="Horário de referência">
            <TimeField
              value={draft.firstDoseTime}
              onChange={(firstDoseTime) => update({ firstDoseTime })}
              accessibilityLabel="Horário de referência da primeira dose"
            />
          </Field>
          {intervalPreview.length ? (
            <Card style={{ marginTop: 12 }}>
              <AppText color="textSecondary">Seus horários ficam:</AppText>
              <View style={[styles.times, { marginTop: Spacing.two }]}>
                {intervalPreview.map((t) => (
                  <View key={t} style={[styles.timePill, { backgroundColor: theme.brandSoft }]}>
                    <AppText variant="bodyStrong" color="brandStrong">
                      {t}
                    </AppText>
                  </View>
                ))}
              </View>
            </Card>
          ) : null}
        </View>
      )}

      {firstLabel ? (
        <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.two }}>
          1ª dose: {firstLabel}.
        </AppText>
      ) : null}

      <Field label="Por quanto tempo?">
        <Segmented
          accessibilityLabel="Tipo de tratamento"
          value={draft.treatmentType}
          onChange={(treatmentType) => update({ treatmentType })}
          options={[
            { value: 'CONTINUOUS', label: 'Uso contínuo' },
            { value: 'TEMPORARY', label: 'Temporário' },
          ]}
        />
        <AppText variant="small" color="textSecondary" style={{ marginTop: 6 }}>
          {draft.treatmentType === 'CONTINUOUS'
            ? 'Sem data para terminar — ex.: pressão, diabetes, tireoide.'
            : 'Tem data para acabar — ex.: antibiótico, anti-inflamatório.'}
        </AppText>
      </Field>
      {draft.treatmentType === 'TEMPORARY' ? (
        <Field label="Por quantos dias?">
          <Stepper
            label={`${draft.durationDays} ${draft.durationDays === 1 ? 'dia' : 'dias'}`}
            accessibilityLabel="Duração do tratamento"
            onDecrement={() => update({ durationDays: Math.max(1, draft.durationDays - 1) })}
            onIncrement={() => update({ durationDays: draft.durationDays + 1 })}
          />
        </Field>
      ) : null}

      <Field label="Observações" optional>
        <TextField
          value={draft.instructions}
          onChangeText={(instructions) => update({ instructions })}
          placeholder="Ex.: tomar em jejum, junto com comida"
          accessibilityLabel="Observações, opcional"
        />
      </Field>
      <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.three }}>
        Siga a prescrição médica. O CareClock não sugere doses.
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  timePill: { minHeight: 44, paddingHorizontal: 16, borderRadius: 22, justifyContent: 'center' },
});
