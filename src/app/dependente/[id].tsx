import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { ProfileColors, Spacing } from '@/constants/theme';
import { useProfiles } from '@/data/hooks';
import { removeProfile } from '@/data/remove-actions';
import { db, repositories } from '@/db/client';
import { doseLogs, medications } from '@/db/schema';
import { formatDateBR, parseDateBR } from '@/lib/format';
import { DependentForm, type DependentFormValue } from '@/ui/dependent-form';
import { AppText, Button, Screen, ScreenTitle } from '@/ui/primitives';
import { eq, inArray } from 'drizzle-orm';

/** T27 / T28 — Editar e remover dependente (US-03). O titular só edita. */
export default function EditDependentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const profile = useProfiles().find((p) => String(p.id) === id);
  const [value, setValue] = useState<DependentFormValue | null>(null);
  const [errors, setErrors] = useState<{ name?: string | null; birthDate?: string | null }>({});

  if (!profile) return null;
  const form: DependentFormValue = value ?? {
    name: profile.name,
    relationship: profile.relationship,
    birthDate: profile.birthDate ? formatDateBR(profile.birthDate) : '',
    color: profile.color ?? ProfileColors[0],
  };

  const save = () => {
    const birthDate = form.birthDate.trim() ? parseDateBR(form.birthDate) : null;
    const next = {
      name: form.name.trim() ? null : 'Informe o nome',
      birthDate: form.birthDate.trim() && !birthDate ? 'Use o formato dd/mm/aaaa' : null,
    };
    setErrors(next);
    if (next.name || next.birthDate) return;
    repositories.profiles.update(profile.id, {
      name: form.name.trim(),
      relationship: profile.isOwner ? null : form.relationship,
      birthDate,
      color: form.color,
    });
    router.back();
  };

  const confirmRemove = () => {
    const meds = db.select().from(medications).where(eq(medications.profileId, profile.id)).all();
    const logs = meds.length
      ? db.select().from(doseLogs).where(inArray(doseLogs.medicationId, meds.map((m) => m.id))).all().length
      : 0;
    const what =
      meds.length === 0
        ? 'Nenhum remédio será afetado.'
        : `Isso apaga ${meds.length} ${meds.length === 1 ? 'remédio' : 'remédios'} (${meds.map((m) => m.name).join(', ')}) e ${logs} ${logs === 1 ? 'registro' : 'registros'} de dose de ${profile.name}.`;
    Alert.alert(`Remover ${profile.name}?`, `${what} Não dá para desfazer.`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: `Remover ${profile.name} e os dados`,
        style: 'destructive',
        onPress: () => {
          removeProfile(profile.id);
          router.back();
        },
      },
    ]);
  };

  const missingName = !form.name.trim();
  return (
    <Screen
      edges={['left', 'right', 'bottom']}
      contentStyle={{ paddingBottom: Spacing.six }}
      footer={
        <>
          {missingName ? (
            <AppText variant="small" color="textSecondary" style={{ textAlign: 'center' }}>
              Digite o nome para salvar
            </AppText>
          ) : null}
          <Button title="Salvar" disabled={missingName} onPress={save} />
        </>
      }>
      <ScreenTitle title={profile.isOwner ? 'Seus dados' : `Editar ${profile.name}`} />
      <DependentForm value={form} onChange={setValue} errors={errors} showRelationship={!profile.isOwner} />
      {!profile.isOwner ? (
        <Button title={`Remover ${profile.name}`} variant="dangerGhost" style={{ marginTop: Spacing.four }} onPress={confirmRemove} />
      ) : null}
    </Screen>
  );
}
