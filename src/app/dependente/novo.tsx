import { router } from 'expo-router';
import { useState } from 'react';

import { ProfileColors, Spacing } from '@/constants/theme';
import { useProfiles } from '@/data/hooks';
import { repositories } from '@/db/client';
import { parseDateBR } from '@/lib/format';
import { DependentForm, type DependentFormValue } from '@/ui/dependent-form';
import { AppText, Button, Screen, ScreenTitle } from '@/ui/primitives';

/** T12 — Novo dependente (US-02). */
export default function NewDependentScreen() {
  const profiles = useProfiles();
  const usedColors = new Set(profiles.map((p) => p.color));
  const [draft, setValue] = useState<DependentFormValue>({ name: '', relationship: null, birthDate: '', color: '' });
  // Os perfis chegam pela consulta ao vivo depois do 1º render: a cor padrão (primeira livre) é resolvida aqui.
  const value = { ...draft, color: draft.color || (ProfileColors.find((c) => !usedColors.has(c)) ?? ProfileColors[1]) };
  const [errors, setErrors] = useState<{ name?: string | null; birthDate?: string | null }>({});

  const save = () => {
    const birthDate = value.birthDate.trim() ? parseDateBR(value.birthDate) : null;
    const next = {
      name: value.name.trim() ? null : 'Informe o nome',
      birthDate: value.birthDate.trim() && !birthDate ? 'Use o formato dd/mm/aaaa' : null,
    };
    setErrors(next);
    if (next.name || next.birthDate) return;
    const created = repositories.profiles.createDependent({
      name: value.name.trim(),
      relationship: value.relationship,
      birthDate,
      color: value.color,
    });
    router.replace({ pathname: '/dependente/adicionado', params: { id: String(created.id) } });
  };

  const missingName = !value.name.trim();
  return (
    <Screen
      edges={['left', 'right', 'bottom']}
      // Folga no fim da rolagem: a ajuda da cor não pode ficar atrás do botão do rodapé.
      contentStyle={{ paddingBottom: Spacing.six }}
      footer={
        <>
          {missingName ? (
            <AppText variant="small" color="textSecondary" style={{ textAlign: 'center' }}>
              Digite o nome para continuar
            </AppText>
          ) : null}
          <Button title="Adicionar" disabled={missingName} onPress={save} />
        </>
      }>
      <ScreenTitle title="Novo dependente" subtitle="Alguém que você ajuda com os remédios." />
      <DependentForm value={value} onChange={setValue} errors={errors} />
    </Screen>
  );
}
