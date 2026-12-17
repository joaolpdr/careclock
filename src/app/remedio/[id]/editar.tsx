import { and, eq } from 'drizzle-orm';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useMedication, useNow, usePrescriptions } from '@/data/hooks';
import { removeMedication } from '@/data/remove-actions';
import { parseQuantity } from '@/data/save-medication';
import { db } from '@/db/client';
import { toMedicationPlan } from '@/db/mappers';
import { createDoseLogRepository } from '@/db/repositories/dose-logs';
import { createMedicationRepository } from '@/db/repositories/medications';
import { createPrescriptionRepository } from '@/db/repositories/prescriptions';
import { doseLogs, type MedicationRow } from '@/db/schema';
import { DEFAULT_VALIDITY_DAYS, requiresPrescription } from '@/domain/prescription';
import { changePlan, type ChangedPlan } from '@/domain/reschedule';
import { stockCountToSave } from '@/domain/stock';
import type { DosageUnit, PrescriptionType, Schedule, TreatmentType } from '@/domain/types';
import {
  formatDateBR,
  formatDose,
  formatLongDate,
  formatTime,
  parseDateBR,
  PRESCRIPTION_HINT,
  PRESCRIPTION_LABEL,
  todayLocal,
  unitLabel,
} from '@/lib/format';
import {
  AppText,
  Button,
  Chip,
  ChipGroup,
  Field,
  ListGroup,
  ListRow,
  Notice,
  OptionRow,
  Row,
  Screen,
  ScreenTitle,
  SectionTitle,
  Segmented,
  Stepper,
  TextField,
} from '@/ui/primitives';
import { AddTimeButton, TimePills } from '@/ui/time-picker';

const STEP: Record<DosageUnit, number> = { comprimido: 0.5, capsula: 1, ml: 0.5, gota: 1, unidade: 1, aplicacao: 1 };
const TYPES: PrescriptionType[] = ['ISENTO', 'SIMPLES', 'CONTROLE_ESPECIAL', 'ANTIMICROBIANO'];
const INTERVALS = [4, 6, 8, 12, 24];

interface Form {
  doseAmount: number;
  scheduleKind: 'FIXED_TIMES' | 'INTERVAL';
  times: string[];
  intervalHours: number;
  treatmentType: TreatmentType;
  durationDays: number;
  prescriptionType: PrescriptionType;
  rxIssuedOn: string;
  rxValidityDays: string;
  /** Nulo enquanto a pessoa não mexeu no campo: ele mostra o estoque atual. */
  stockQuantity: string | null;
  /** O que o campo mostrava quando a pessoa começou a mexer nele. */
  stockShown: string;
  unitsPerPackage: string;
  renewalLeadDays: number;
  lowStockLeadDays: number;
  instructions: string;
}

function initialForm(med: MedicationRow, rx: { issuedOn: string; validityDays: number } | undefined): Form {
  return {
    doseAmount: med.doseAmount,
    scheduleKind: med.scheduleKind,
    times: med.scheduleTimes ?? ['08:00'],
    intervalHours: med.intervalHours ?? 8,
    treatmentType: med.treatmentType,
    durationDays: med.durationDays ?? 7,
    prescriptionType: med.prescriptionType,
    rxIssuedOn: rx ? formatDateBR(rx.issuedOn) : '',
    rxValidityDays: rx ? String(rx.validityDays) : String(DEFAULT_VALIDITY_DAYS[med.prescriptionType] ?? ''),
    stockQuantity: null,
    stockShown: '',
    unitsPerPackage: med.unitsPerPackage != null ? String(med.unitsPerPackage) : '',
    renewalLeadDays: med.renewalLeadDays,
    lowStockLeadDays: med.lowStockLeadDays,
    instructions: med.instructions ?? '',
  };
}

/** T3 / T33 — Editar, encerrar ou excluir remédio (US-13; completa receita e estoque, US-11). */
export default function EditMedicationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const med = useMedication(Number(id));
  const prescriptions = usePrescriptions();
  const current = useMemo(() => prescriptions.find((p) => p.medicationId === Number(id)), [prescriptions, id]);
  const [form, setForm] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const now = useNow(60_000);

  if (!med) return null;
  const f = form ?? initialForm(med, current);
  const set = (patch: Partial<Form>) => setForm({ ...f, ...patch });
  const step = STEP[med.unit];
  const needsRx = requiresPrescription(f.prescriptionType);
  const currentStock = med.stockKnown ? String(med.stockQuantity) : '';
  const schedule: Schedule =
    f.scheduleKind === 'FIXED_TIMES' ? { kind: 'FIXED_TIMES', times: f.times } : { kind: 'INTERVAL', intervalHours: f.intervalHours };
  const planOf = (at: Date): ChangedPlan =>
    changePlan({
      before: toMedicationPlan(med),
      schedule,
      treatmentType: f.treatmentType,
      durationDays: f.durationDays,
      now: at,
      lastRecordedAt: createDoseLogRepository(db).lastRecordedAt(med.id),
    });
  const planTouched =
    form != null &&
    (f.scheduleKind !== med.scheduleKind ||
      f.intervalHours !== (med.intervalHours ?? 8) ||
      f.times.join() !== (med.scheduleTimes ?? ['08:00']).join() ||
      f.treatmentType !== med.treatmentType ||
      f.durationDays !== (med.durationDays ?? 7));

  const addTime = (t: string) => {
    setErrors({ ...errors, time: null });
    if (!f.times.includes(t)) set({ times: [...f.times, t].sort() });
  };

  const save = () => {
    const next: Record<string, string | null> = {};
    if (f.scheduleKind === 'FIXED_TIMES' && !f.times.length) next.time = 'Escolha pelo menos um horário';
    const issued = f.rxIssuedOn.trim() ? parseDateBR(f.rxIssuedOn) : null;
    if (needsRx && f.rxIssuedOn.trim()) {
      if (!issued) next.rxIssuedOn = 'Use o formato dd/mm/aaaa';
      else if (issued > todayLocal()) next.rxIssuedOn = 'A data não pode ser no futuro';
      if (!(Number(f.rxValidityDays) > 0)) next.rxValidityDays = 'Informe a validade em dias';
    }
    // Só vira contagem se a pessoa mudou o campo: não regrava o estoque de quando a tela abriu.
    const stockText = stockCountToSave(f.stockQuantity, f.stockShown);
    const stock = stockText?.trim() ? parseQuantity(stockText) : null;
    if (stockText?.trim() && stock == null) next.stockQuantity = 'Quantidade inválida';
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;

    try {
      const plan = planOf(new Date());
      db.transaction((tx) => {
        const meds = createMedicationRepository(tx as unknown as typeof db);
        const rx = createPrescriptionRepository(tx as unknown as typeof db);
        meds.update(med.id, {
          doseAmount: f.doseAmount,
          schedule,
          // Mudou o horário: a 1ª dose passa a ser a próxima do novo esquema, e o fim do tratamento temporário não muda.
          startsAt: plan.startsAt,
          treatmentType: f.treatmentType,
          durationDays: plan.durationDays,
          prescriptionType: f.prescriptionType,
          unitsPerPackage: f.unitsPerPackage.trim() ? parseQuantity(f.unitsPerPackage) : null,
          renewalLeadDays: f.renewalLeadDays,
          lowStockLeadDays: f.lowStockLeadDays,
          instructions: f.instructions.trim() || null,
          ...(stock != null ? { stockQuantity: stock, stockKnown: true } : {}),
        });
        const validity = Number(f.rxValidityDays);
        if (needsRx && issued && (issued !== current?.issuedOn || validity !== current?.validityDays)) {
          rx.add({ medicationId: med.id, issuedOn: issued, validityDays: validity });
        }
      });
      router.back();
    } catch (e) {
      Alert.alert('Não foi possível salvar', e instanceof Error ? e.message : String(e));
    }
  };

  const endTreatment = () =>
    Alert.alert(`Encerrar ${med.name}?`, 'Os lembretes param hoje. O remédio vai para “Tratamentos encerrados” e o histórico fica guardado.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Encerrar tratamento',
        onPress: () => {
          createMedicationRepository(db).archive(med.id, todayLocal());
          router.dismissTo('/remedios');
        },
      },
    ]);

  const remove = () => {
    const logs = db.select().from(doseLogs).where(and(eq(doseLogs.medicationId, med.id))).all().length;
    Alert.alert(
      `Excluir ${med.name}?`,
      `Apaga o remédio, as receitas e ${logs} ${logs === 1 ? 'registro' : 'registros'} de dose. Não dá para desfazer. Se o médico só suspendeu, prefira “Encerrar tratamento”.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Excluir definitivamente',
          style: 'destructive',
          onPress: () => {
            removeMedication(med.id);
            router.dismissTo('/remedios');
          },
        },
      ],
    );
  };

  return (
    <Screen edges={['left', 'right', 'bottom']} footer={<Button title="Salvar alterações" onPress={save} />}>
      <ScreenTitle eyebrow="Editar remédio" title={[med.name, med.strength].filter(Boolean).join(' ')} />

      <Field label="Quantidade por dose">
        <Stepper
          label={formatDose(f.doseAmount, med.unit)}
          accessibilityLabel="Quantidade por dose"
          onDecrement={() => set({ doseAmount: Math.max(step, f.doseAmount - step) })}
          onIncrement={() => set({ doseAmount: f.doseAmount + step })}
        />
      </Field>

      <Field label="Horários">
        <Segmented
          value={f.scheduleKind}
          onChange={(scheduleKind) => set({ scheduleKind })}
          options={[
            { value: 'FIXED_TIMES', label: 'Horários fixos' },
            { value: 'INTERVAL', label: 'A cada X horas' },
          ]}
        />
      </Field>
      {f.scheduleKind === 'FIXED_TIMES' ? (
        <View style={{ marginTop: 12 }}>
          <TimePills times={f.times} onRemove={(t) => set({ times: f.times.filter((x) => x !== t) })} />
          {f.times.length === 0 ? (
            <AppText variant="small" color={errors.time ? 'danger' : 'textSecondary'} style={{ marginTop: Spacing.two }}>
              Escolha pelo menos um horário.
            </AppText>
          ) : null}
          <AddTimeButton title={f.times.length ? 'Adicionar horário' : 'Escolher horário'} onAdd={addTime} />
        </View>
      ) : (
        <View style={{ marginTop: 12 }}>
          <ChipGroup>
            {INTERVALS.map((h) => (
              <Chip key={h} label={`${h} horas`} selected={f.intervalHours === h} onPress={() => set({ intervalHours: h })} />
            ))}
          </ChipGroup>
        </View>
      )}

      <Field label="Tipo de tratamento">
        <Segmented
          value={f.treatmentType}
          onChange={(treatmentType) => set({ treatmentType })}
          options={[
            { value: 'CONTINUOUS', label: 'Uso contínuo' },
            { value: 'TEMPORARY', label: 'Temporário' },
          ]}
        />
      </Field>
      {f.treatmentType === 'TEMPORARY' ? (
        <Field label="Duração">
          <Stepper
            label={`${f.durationDays} dias`}
            accessibilityLabel="Duração do tratamento"
            onDecrement={() => set({ durationDays: Math.max(1, f.durationDays - 1) })}
            onIncrement={() => set({ durationDays: f.durationDays + 1 })}
          />
        </Field>
      ) : null}

      {planTouched ? <PlanPreview plan={planOf} now={now} temporary={f.treatmentType === 'TEMPORARY'} /> : null}

      <SectionTitle title="Receita" />
      {TYPES.map((t) => (
        <OptionRow
          key={t}
          title={PRESCRIPTION_LABEL[t]}
          subtitle={PRESCRIPTION_HINT[t]}
          selected={f.prescriptionType === t}
          onPress={() => set({ prescriptionType: t })}
        />
      ))}
      {needsRx ? (
        <>
          <Row style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>
              <Field label="Emitida em">
                <TextField
                  value={f.rxIssuedOn}
                  onChangeText={(rxIssuedOn) => set({ rxIssuedOn })}
                  placeholder="dd/mm/aaaa"
                  keyboardType="numbers-and-punctuation"
                  accessibilityLabel="Data de emissão da receita"
                  error={errors.rxIssuedOn}
                />
              </Field>
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Validade (dias)">
                <TextField
                  value={f.rxValidityDays}
                  onChangeText={(v) => set({ rxValidityDays: v.replace(/\D/g, '') })}
                  keyboardType="number-pad"
                  accessibilityLabel="Validade da receita em dias"
                  error={errors.rxValidityDays}
                />
              </Field>
            </View>
          </Row>
          <Field label="Avisar antes de vencer">
            <Stepper
              label={`${f.renewalLeadDays} dias`}
              accessibilityLabel="Antecedência do aviso de receita"
              onDecrement={() => set({ renewalLeadDays: Math.max(0, f.renewalLeadDays - 1) })}
              onIncrement={() => set({ renewalLeadDays: f.renewalLeadDays + 1 })}
            />
          </Field>
        </>
      ) : null}

      <SectionTitle title="Estoque" />
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Field label="Tenho agora">
            <TextField
              value={f.stockQuantity ?? currentStock}
              onChangeText={(stockQuantity) => set({ stockQuantity, stockShown: f.stockQuantity == null ? currentStock : f.stockShown })}
              keyboardType="decimal-pad"
              placeholder={unitLabel(med.unit, 2)}
              accessibilityLabel={`Quantos ${unitLabel(med.unit, 2)} você tem agora`}
              error={errors.stockQuantity}
            />
          </Field>
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Embalagem vem com">
            <TextField
              value={f.unitsPerPackage}
              onChangeText={(unitsPerPackage) => set({ unitsPerPackage })}
              keyboardType="decimal-pad"
              accessibilityLabel="Quantidade da embalagem"
            />
          </Field>
        </View>
      </Row>
      <Field label="Avisar quando o estoque durar menos de">
        <Stepper
          label={`${f.lowStockLeadDays} dias`}
          accessibilityLabel="Antecedência do aviso de estoque"
          onDecrement={() => set({ lowStockLeadDays: Math.max(0, f.lowStockLeadDays - 1) })}
          onIncrement={() => set({ lowStockLeadDays: f.lowStockLeadDays + 1 })}
        />
      </Field>

      <Field label="Observações" optional>
        <TextField value={f.instructions} onChangeText={(instructions) => set({ instructions })} accessibilityLabel="Observações" />
      </Field>

      {!med.archived ? (
        <>
          <SectionTitle title="Parar este remédio" />
          <ListGroup>
            <ListRow title="Encerrar tratamento" subtitle="O médico suspendeu. O histórico fica guardado." onPress={endTreatment} />
            <ListRow title="Excluir remédio" subtitle="Cadastrei errado. Apaga o remédio e o histórico." danger onPress={remove} last />
          </ListGroup>
        </>
      ) : null}
    </Screen>
  );
}

/** "Quinta-feira, 17 de dezembro, às 09:00". */
const when = (date: Date) => `${formatLongDate(date)}, às ${formatTime(date)}`;

/** Antes de salvar: quando é a próxima dose e até quando vai o tratamento. */
function PlanPreview({ plan: planOf, now, temporary }: { plan: (now: Date) => ChangedPlan; now: Date; temporary: boolean }) {
  let plan: ChangedPlan;
  try {
    plan = planOf(now);
  } catch (e) {
    return <Notice tone="danger" icon="alarm" title="Não dá para salvar assim" text={e instanceof Error ? e.message : String(e)} />;
  }
  const lines = [
    plan.firstDose ? `Próxima dose: ${when(plan.firstDose)}.` : null,
    temporary
      ? plan.lastDose && plan.lastDose >= now
        ? `Última dose do tratamento: ${when(plan.lastDose)}.`
        : 'Com essa duração, o tratamento já terminou.'
      : 'Uso contínuo, sem data para acabar.',
  ].filter(Boolean);
  return (
    <View style={{ marginTop: Spacing.three }}>
      <Notice tone="info" icon="clock" title="Depois de salvar" text={lines.join('\n')} />
    </View>
  );
}
