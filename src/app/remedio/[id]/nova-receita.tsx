import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { deletePrescriptionPhoto, discardTemporaryPhoto, pickPrescriptionPhoto, savePrescriptionPhoto } from '@/data/prescription-photo';
import { repositories } from '@/db/client';
import type { MedicationRow, PrescriptionRow } from '@/db/schema';
import { DEFAULT_VALIDITY_DAYS, prescriptionRenewal } from '@/domain/prescription';
import { formatDateBR, formatDayMonth, parseDateBR, PRESCRIPTION_LABEL, todayLocal } from '@/lib/format';
import { successBuzz } from '@/lib/haptics';
import { Icon } from '@/ui/icon';
import { AppText, Button, EmptyState, Field, Notice, Row, Screen, TextField } from '@/ui/primitives';

/** Dez anos: acima disso é erro de digitação. */
const MAX_VALIDITY_DAYS = 3650;

/** T16 — Nova receita: os campos já vêm preenchidos para salvar em um toque (US-21, US-23). */
export default function NewPrescriptionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Leitura única: os valores sugeridos não podem mudar enquanto a pessoa preenche.
  const [data] = useState(() => {
    const med = repositories.medications.get(Number(id));
    return med ? { med, current: repositories.prescriptions.current(med.id) } : null;
  });
  if (!data) {
    return (
      <Screen edges={['left', 'right', 'bottom']}>
        <EmptyState icon="prescription" title="Remédio não encontrado" text="Ele pode ter sido excluído." />
      </Screen>
    );
  }
  return <NewPrescriptionForm {...data} />;
}

function NewPrescriptionForm({ med, current }: { med: MedicationRow; current: PrescriptionRow | undefined }) {
  const [issuedOn, setIssuedOn] = useState(() => formatDateBR(todayLocal()));
  const [validityDays, setValidityDays] = useState(() => String(DEFAULT_VALIDITY_DAYS[med.prescriptionType] ?? ''));
  const [prescriber, setPrescriber] = useState(current?.prescriber ?? '');
  const [photo, setPhoto] = useState<string | null>(null);
  // Vale para trocar, remover, salvar ou sair da tela.
  useEffect(() => (photo ? () => discardTemporaryPhoto(photo) : undefined), [photo]);
  const [errors, setErrors] = useState<{ issuedOn?: string; validityDays?: string }>({});
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const today = todayLocal();
  const issued = parseDateBR(issuedOn);
  const validity = Number(validityDays);
  const validityOk = Number.isInteger(validity) && validity > 0 && validity <= MAX_VALIDITY_DAYS;
  const renewal = issued && issued <= today && validityOk ? prescriptionRenewal({ issuedOn: issued, validityDays: validity }, today, med.renewalLeadDays) : null;
  const olderThanCurrent = !!(issued && current && issued < current.issuedOn);

  const choosePhoto = async (source: 'camera' | 'library') => {
    try {
      const result = await pickPrescriptionPhoto(source);
      if (result.status === 'picked') setPhoto(result.uri);
      else if (result.status === 'denied') {
        Alert.alert('Câmera sem permissão', 'Libere a câmera nos ajustes do celular ou escolha uma foto da galeria.', [
          { text: 'Agora não', style: 'cancel' },
          { text: 'Abrir ajustes', onPress: () => void Linking.openSettings() },
        ]);
      }
    } catch {
      Alert.alert('Não foi possível abrir', source === 'camera' ? 'A câmera não respondeu. Tente escolher uma foto da galeria.' : 'A galeria não respondeu. Tente de novo.');
    }
  };

  const save = async () => {
    if (busy.current) return; // toque duplo criaria duas receitas
    const next: typeof errors = {};
    if (!issued) next.issuedOn = 'Use o formato dd/mm/aaaa';
    else if (issued > today) next.issuedOn = 'A data não pode ser no futuro';
    if (!validityOk) next.validityDays = 'Informe a validade em dias';
    setErrors(next);
    if (!issued || Object.keys(next).length) return;

    busy.current = true;
    setSaving(true);
    let photoUri: string | null = null;
    try {
      if (photo) photoUri = await savePrescriptionPhoto(photo, med.id);
      repositories.prescriptions.add({ medicationId: med.id, issuedOn: issued, validityDays: validity, prescriber, photoUri });
    } catch (e) {
      if (photoUri) deletePrescriptionPhoto(photoUri);
      busy.current = false;
      setSaving(false);
      Alert.alert('Não foi possível salvar', e instanceof Error ? e.message : String(e));
      return;
    }
    successBuzz();
    if (router.canGoBack()) router.back();
    else router.replace(`/remedio/${med.id}`);
  };

  return (
    <Screen edges={['left', 'right', 'bottom']} footer={<Button title="Salvar receita" loading={saving} onPress={save} />}>
      <AppText variant="title" accessibilityRole="header">
        {[med.name, med.strength].filter(Boolean).join(' ')}
      </AppText>
      <AppText color="textSecondary">
        {PRESCRIPTION_LABEL[med.prescriptionType]}
      </AppText>

      <Row style={{ alignItems: 'flex-start', marginTop: Spacing.one }}>
        <View style={{ flex: 1 }}>
          <Field label="Emitida em">
            <TextField
              value={issuedOn}
              onChangeText={setIssuedOn}
              placeholder="dd/mm/aaaa"
              keyboardType="numbers-and-punctuation"
              accessibilityLabel="Data de emissão da receita"
              error={errors.issuedOn}
            />
          </Field>
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Validade (dias)">
            <TextField
              value={validityDays}
              onChangeText={(value) => setValidityDays(value.replace(/\D/g, ''))}
              keyboardType="number-pad"
              accessibilityLabel="Validade da receita em dias"
              error={errors.validityDays}
            />
          </Field>
        </View>
      </Row>
      <AppText variant="small" color="textSecondary" style={{ marginTop: 6 }}>
        A validade é uma sugestão. Confira na receita.
      </AppText>

      <Field label="Médico" optional>
        <TextField value={prescriber} onChangeText={setPrescriber} placeholder="Nome de quem receitou" autoCapitalize="words" accessibilityLabel="Nome do médico, opcional" />
      </Field>

      <Field label="Foto da receita" optional>
        {photo ? <Image source={{ uri: photo }} cachePolicy="memory" style={styles.photo} contentFit="cover" accessible accessibilityLabel="Foto da receita escolhida" /> : null}
        <View style={styles.photoActions}>
          <Button title={photo ? 'Tirar outra' : 'Tirar foto'} variant="secondary" compact icon={<Icon name="camera" size={18} />} onPress={() => choosePhoto('camera')} />
          <Button title="Galeria" variant="secondary" compact icon={<Icon name="photo" size={18} />} accessibilityLabel="Escolher foto da galeria" onPress={() => choosePhoto('library')} />
          {photo ? <Button title="Remover" variant="dangerGhost" compact accessibilityLabel="Remover foto" onPress={() => setPhoto(null)} /> : null}
        </View>
      </Field>

      {renewal ? (
        <View accessibilityLiveRegion="polite" style={{ marginTop: Spacing.three }}>
          {renewal.status === 'EXPIRED' ? (
            <Notice icon="blocked" tone="danger" title={`Esta receita já venceu em ${formatDateBR(renewal.expiresOn)}`} text="Confira a data e a validade." />
          ) : (
            <Notice
              icon="calendar"
              tone="brand"
              title={`Vence em ${formatDateBR(renewal.expiresOn)}`}
              text={
                renewal.alertOn > today
                  ? `Vamos avisar em ${formatDayMonth(renewal.alertOn)}.`
                  : `Já está perto de vencer: ${renewal.daysUntilExpiry === 1 ? 'falta 1 dia' : `faltam ${renewal.daysUntilExpiry} dias`}.`
              }
            />
          )}
        </View>
      ) : null}
      {olderThanCurrent && current ? (
        <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.two }}>
          Já existe uma receita mais recente, de {formatDateBR(current.issuedOn)}. Esta entra só no histórico.
        </AppText>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  photo: { height: 200, borderRadius: Radius.sm, marginBottom: Spacing.two },
  photoActions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
