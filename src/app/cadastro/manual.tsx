import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Radius } from '@/constants/theme';
import { useMedicationDraft } from '@/data/medication-draft';
import type { DosageUnit } from '@/domain/types';
import { useTheme } from '@/hooks/use-theme';
import { RegistrationHeader } from '@/ui/registration-header';
import { Icon, type IconName } from '@/ui/icon';
import { AppText, Button, Field, Screen, TextField } from '@/ui/primitives';
import { WhoPicker } from '@/ui/who-picker';

const FORMS: { label: string; icon: IconName; unit: DosageUnit }[] = [
  { label: 'Comprimido', icon: 'pill', unit: 'comprimido' },
  { label: 'Cápsula', icon: 'capsule', unit: 'capsula' },
  { label: 'Gotas', icon: 'drop', unit: 'gota' },
  { label: 'Xarope', icon: 'bottle', unit: 'ml' },
  { label: 'Injeção', icon: 'syringe', unit: 'aplicacao' },
  { label: 'Outra', icon: 'plus', unit: 'unidade' },
];

/** T23 — Cadastro manual, fora do catálogo (US-07). */
export default function ManualEntryScreen() {
  const theme = useTheme();
  const { draft, update } = useMedicationDraft();
  const [name, setName] = useState(draft.catalogId ? '' : draft.name);
  const [strength, setStrength] = useState(draft.catalogId ? '' : draft.strength);
  const [form, setForm] = useState(draft.catalogId ? 'Comprimido' : draft.form);
  const [error, setError] = useState<string | null>(null);

  const next = () => {
    if (!name.trim()) return setError('Informe o nome do remédio');
    const chosen = FORMS.find((f) => f.label === form) ?? FORMS[0];
    update({
      catalogId: null,
      name: name.trim(),
      strength: strength.trim(),
      // Nome-só escolhido na lista traz o princípio ativo: mantém enquanto o nome não mudar (aviso de duplicado).
      activeIngredient: name.trim() === draft.name ? draft.activeIngredient : null,
      form: chosen.label,
      unit: chosen.unit,
      packageSize: null,
      prescriptionFromCatalog: false,
      doseAmount: chosen.unit === 'gota' ? 10 : chosen.unit === 'ml' ? 5 : 1,
    });
    router.push('/cadastro/dose');
  };

  return (
    <Screen
      edges={['left', 'right', 'bottom']}
      footer={
        <>
          {name.trim() && draft.profileId ? null : (
            <AppText variant="small" color="textSecondary" style={{ textAlign: 'center' }}>
              {draft.profileId ? 'Digite o nome do remédio para continuar.' : 'Escolha para quem é o remédio.'}
            </AppText>
          )}
          <Button title="Continuar" disabled={!name.trim() || !draft.profileId} onPress={next} />
        </>
      }>
      <RegistrationHeader step={1} title="Digite o remédio" />
      <WhoPicker value={draft.profileId} onChange={(profileId) => update({ profileId })} />
      <Field label="Nome">
        <TextField
          value={name}
          onChangeText={(v) => {
            setName(v);
            setError(null);
          }}
          placeholder="Ex.: Vitamina D manipulada"
          accessibilityLabel="Nome do remédio"
          error={error}
        />
      </Field>
      <Field label="Concentração" optional>
        <TextField value={strength} onChangeText={setStrength} placeholder="Ex.: 2.000 UI, 500 mg" accessibilityLabel="Concentração, opcional" />
      </Field>
      <Field label="Forma" hint="Sem o catálogo, você escolhe o tipo de receita no passo 3.">
        <View style={styles.grid} accessibilityRole="radiogroup">
          {FORMS.map((f) => {
            const on = f.label === form;
            return (
              <Pressable
                key={f.label}
                onPress={() => setForm(f.label)}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={f.label}
                style={[styles.form, { borderColor: on ? theme.brand : theme.border, backgroundColor: on ? theme.brandSoft : theme.surface }]}>
                <Icon name={f.icon} size={24} color={on ? 'brandStrong' : 'textSecondary'} />
                <AppText variant="smallStrong" color={on ? 'brandStrong' : 'text'}>
                  {f.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </Field>
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  form: { width: '31.5%', minHeight: 76, borderRadius: Radius.sm, borderWidth: 2, alignItems: 'center', justifyContent: 'center', gap: 2 },
});
