import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useDefaultLeadDays } from '@/data/alert-defaults';
import { useActiveMedications } from '@/data/hooks';
import { useMedicationDraft } from '@/data/medication-draft';
import { draftSchedule, parseQuantity, saveDraft, validateDraft, type DraftErrors } from '@/data/save-medication';
import { scheduleFromRow } from '@/db/mappers';
import { findSameActiveIngredient } from '@/domain/duplicates';
import { DEFAULT_VALIDITY_DAYS, prescriptionRenewal, requiresPrescription } from '@/domain/prescription';
import type { PrescriptionType } from '@/domain/types';
import {
  formatDayMonth,
  formatDose,
  formatSchedule,
  parseDateBR,
  PRESCRIPTION_HINT,
  PRESCRIPTION_LABEL,
  todayLocal,
  TREATMENT_LABEL,
  unitLabel,
} from '@/lib/format';
import { RegistrationHeader } from '@/ui/registration-header';
import { Icon, type IconName } from '@/ui/icon';
import { AppText, Button, Card, Field, LinkButton, OptionRow, Row, Screen, SectionTitle, Segmented, TextField } from '@/ui/primitives';

const TYPES: PrescriptionType[] = ['ISENTO', 'SIMPLES', 'CONTROLE_ESPECIAL', 'ANTIMICROBIANO'];

/** T11 — Passo 3: receita e estoque, ambos opcionais (US-09, US-11, US-12, US-21, US-24). */
export default function PrescriptionAndStockScreen() {
  const { draft, update } = useMedicationDraft();
  const activeMeds = useActiveMedications();
  const { renewalLeadDays } = useDefaultLeadDays();
  const [errors, setErrors] = useState<DraftErrors>({});
  const [changingType, setChangingType] = useState(!draft.prescriptionFromCatalog);
  const [saving, setSaving] = useState(false);

  const needsRx = requiresPrescription(draft.prescriptionType);
  const issued = parseDateBR(draft.rxIssuedOn);
  const validity = Number(draft.rxValidityDays);
  const renewal = issued && validity > 0 && issued <= todayLocal() ? prescriptionRenewal({ issuedOn: issued, validityDays: validity }, todayLocal(), renewalLeadDays) : null;
  const stock = parseQuantity(draft.stockQuantity);

  const setType = (prescriptionType: PrescriptionType) => {
    const suggested = DEFAULT_VALIDITY_DAYS[prescriptionType];
    update({ prescriptionType, rxValidityDays: suggested ? String(suggested) : draft.rxValidityDays });
    setChangingType(false);
  };

  const persist = () => {
    try {
      setSaving(true);
      const med = saveDraft(draft);
      router.replace({ pathname: '/cadastro/salvo', params: { id: String(med.id) } });
    } catch (e) {
      setSaving(false);
      Alert.alert('Não foi possível salvar', e instanceof Error ? e.message : String(e));
    }
  };

  const save = () => {
    const next = validateDraft(draft);
    setErrors(next);
    if (Object.keys(next).length) return;
    const same = findSameActiveIngredient(
      activeMeds.filter((m) => m.profileId === draft.profileId),
      draft.activeIngredient,
    );
    if (!same.length) return persist();
    const existing = same[0];
    // T24 — aviso de princípio ativo repetido (US-12)
    Alert.alert(
      `Já existe um remédio com ${draft.activeIngredient}`,
      `${[existing.name, existing.strength].filter(Boolean).join(' ')} já está cadastrado para esta pessoa (${formatSchedule(scheduleFromRow(existing))}). Tomar os dois pode ser dose dupla.`,
      [
        { text: 'Ver o que já existe', onPress: () => router.push(`/remedio/${existing.id}`) },
        { text: 'É isso mesmo, salvar', onPress: persist },
        { text: 'Cancelar', style: 'cancel' },
      ],
    );
  };

  return (
    <Screen edges={['left', 'right', 'bottom']} footer={<Button title="Salvar remédio" loading={saving} onPress={save} />}>
      <RegistrationHeader step={3} title="Receita e estoque" eyebrow="opcional" />
      <AppText color="textSecondary" style={{ marginTop: Spacing.one }}>
        Sem a receita ou a caixa por perto? Salve agora e complete depois.
      </AppText>

      <SectionTitle title="Receita" />
      {changingType ? (
        TYPES.map((t) => (
          <OptionRow key={t} title={PRESCRIPTION_LABEL[t]} subtitle={PRESCRIPTION_HINT[t]} selected={draft.prescriptionType === t} onPress={() => setType(t)} />
        ))
      ) : (
        <>
          <OptionRow
            title={PRESCRIPTION_LABEL[draft.prescriptionType]}
            subtitle={`Veio do catálogo · ${PRESCRIPTION_HINT[draft.prescriptionType].toLowerCase()}`}
            selected
            onPress={() => setChangingType(true)}
          />
          <LinkButton title="Trocar o tipo de receita" onPress={() => setChangingType(true)} />
        </>
      )}

      {needsRx ? (
        <View style={{ marginTop: 12 }}>
          <Segmented
            accessibilityLabel="Receita"
            value={draft.rxLater ? 'later' : 'now'}
            onChange={(v) => update({ rxLater: v === 'later' })}
            options={[
              { value: 'now', label: 'Tenho aqui' },
              { value: 'later', label: 'Adicionar depois' },
            ]}
          />
          {draft.rxLater ? (
            <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.two }}>
              O remédio fica marcado com “Falta a receita” até você completar.
            </AppText>
          ) : (
            <>
              <Row style={{ alignItems: 'flex-start', marginTop: Spacing.one }}>
                <View style={{ flex: 1 }}>
                  <Field label="Emitida em">
                    <TextField
                      value={draft.rxIssuedOn}
                      onChangeText={(rxIssuedOn) => update({ rxIssuedOn })}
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
                      value={draft.rxValidityDays}
                      onChangeText={(rxValidityDays) => update({ rxValidityDays: rxValidityDays.replace(/\D/g, '') })}
                      keyboardType="number-pad"
                      accessibilityLabel="Validade da receita em dias"
                      error={errors.rxValidityDays}
                    />
                  </Field>
                </View>
              </Row>
              {renewal ? (
                <AppText
                  variant="small"
                  color={renewal.status === 'VALID' ? 'textSecondary' : 'danger'}
                  style={{ marginTop: 6 }}
                  accessibilityLiveRegion="polite">
                  {renewal.status === 'EXPIRED'
                    ? `Esta receita venceu em ${formatDayMonth(renewal.expiresOn)}.`
                    : `Vence em ${formatDayMonth(renewal.expiresOn)} — daqui a ${renewal.daysUntilExpiry} ${renewal.daysUntilExpiry === 1 ? 'dia' : 'dias'}.`}
                </AppText>
              ) : (
                <AppText variant="small" color="textSecondary" style={{ marginTop: 6 }}>
                  Validade sugerida para {PRESCRIPTION_LABEL[draft.prescriptionType].toLowerCase()}. Confira na receita.
                </AppText>
              )}
            </>
          )}
        </View>
      ) : null}

      <SectionTitle title="Estoque" />
      <Segmented
        accessibilityLabel="Estoque"
        value={draft.stockLater ? 'later' : 'now'}
        onChange={(v) => update({ stockLater: v === 'later' })}
        options={[
          { value: 'now', label: 'Tenho aqui' },
          { value: 'later', label: 'Adicionar depois' },
        ]}
      />
      {draft.stockLater ? (
        <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.two }}>
          Sem o estoque, não dá para prever quando o remédio acaba.
        </AppText>
      ) : (
        <Row style={{ alignItems: 'flex-start', marginTop: Spacing.one }}>
          <View style={{ flex: 1 }}>
            <Field label="Tenho agora">
              <TextField
                value={draft.stockQuantity}
                onChangeText={(stockQuantity) => update({ stockQuantity })}
                keyboardType="decimal-pad"
                placeholder={unitLabel(draft.unit, 2)}
                accessibilityLabel={`Quantos ${unitLabel(draft.unit, 2)} você tem agora`}
                error={errors.stockQuantity}
              />
            </Field>
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Embalagem vem com">
              <TextField
                value={draft.packageSize != null ? String(draft.packageSize) : ''}
                onChangeText={(v) => update({ packageSize: parseQuantity(v) })}
                keyboardType="decimal-pad"
                placeholder="Ex.: 30"
                accessibilityLabel="Quantidade da embalagem"
              />
            </Field>
          </View>
        </Row>
      )}

      <SectionTitle title="Resumo" />
      <Card>
        <AppText variant="subheading">{[draft.name, draft.strength].filter(Boolean).join(' ')}</AppText>
        <AppText variant="small" color="textSecondary">
          {TREATMENT_LABEL[draft.treatmentType]}
          {draft.treatmentType === 'TEMPORARY' ? ` · ${draft.durationDays} dias` : ''} · {PRESCRIPTION_LABEL[draft.prescriptionType]}
        </AppText>
        <View style={{ marginTop: 10, gap: Spacing.two }}>
          <SummaryLine icon="alarm">{`${formatDose(draft.doseAmount, draft.unit)} · ${formatSchedule(draftSchedule(draft))}`}</SummaryLine>
          <SummaryLine icon="stock">
            {draft.stockLater || stock == null ? 'Estoque: adicionar depois' : `${stock} ${unitLabel(draft.unit, stock)} em casa`}
          </SummaryLine>
          {needsRx ? (
            <SummaryLine icon="prescription">
              {draft.rxLater || !renewal ? 'Receita: adicionar depois' : `Receita vence em ${formatDayMonth(renewal.expiresOn)}`}
            </SummaryLine>
          ) : null}
        </View>
      </Card>
    </Screen>
  );
}

function SummaryLine({ icon, children }: { icon: IconName; children: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Icon name={icon} size={15} color="textSecondary" />
      <AppText variant="small" style={{ flex: 1 }}>
        {children}
      </AppText>
    </View>
  );
}
