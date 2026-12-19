import { Pressable, StyleSheet, View } from 'react-native';

import { ProfileColors, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { DateField } from './date-field';
import { Avatar, Chip, ChipGroup, Field, TextField } from './primitives';

export const RELATIONSHIPS = ['Mãe', 'Pai', 'Filha', 'Filho', 'Esposa', 'Marido', 'Avó', 'Avô', 'Outro'];

export interface DependentFormValue {
  name: string;
  relationship: string | null;
  birthDate: string; // dd/mm/aaaa digitado
  color: string;
}

/** Campos comuns a "Novo dependente" (T12) e "Editar dependente" (T27). */
export function DependentForm({
  value,
  onChange,
  errors,
  showRelationship = true,
}: {
  value: DependentFormValue;
  onChange: (value: DependentFormValue) => void;
  errors: { name?: string | null; birthDate?: string | null };
  showRelationship?: boolean;
}) {
  const theme = useTheme();
  const set = (patch: Partial<DependentFormValue>) => onChange({ ...value, ...patch });
  return (
    <>
      <View style={{ alignItems: 'center', marginTop: Spacing.three }}>
        <Avatar name={value.name || '?'} color={value.color} size={80} />
      </View>
      <Field label="Nome">
        <TextField value={value.name} onChangeText={(name) => set({ name })} autoCapitalize="words" accessibilityLabel="Nome" error={errors.name} />
      </Field>
      {showRelationship ? (
        <Field label="Parentesco">
          <ChipGroup>
            {RELATIONSHIPS.map((r) => (
              <Chip key={r} label={r} selected={value.relationship === r} onPress={() => set({ relationship: value.relationship === r ? null : r })} />
            ))}
          </ChipGroup>
        </Field>
      ) : null}
      <Field label="Data de nascimento" optional>
        <DateField
          value={value.birthDate}
          onChange={(birthDate) => set({ birthDate })}
          accessibilityLabel="Data de nascimento, opcional"
          wheel
          optional
          initial={new Date(1960, 0, 1)}
          maximumDate={new Date()}
          error={errors.birthDate}
        />
      </Field>
      <Field label="Cor" hint="Ajuda a reconhecer de quem é cada dose na tela Hoje.">
        <View style={styles.colors} accessibilityRole="radiogroup">
          {ProfileColors.map((c, i) => (
            <Pressable
              key={c}
              accessibilityRole="radio"
              accessibilityLabel={`Cor ${i + 1}`}
              accessibilityState={{ checked: value.color === c }}
              onPress={() => set({ color: c })}
              style={[styles.dot, { backgroundColor: c, borderColor: value.color === c ? theme.text : 'transparent' }]}
            />
          ))}
        </View>
      </Field>
    </>
  );
}

const styles = StyleSheet.create({
  colors: { flexDirection: 'row', gap: 12 },
  dot: { width: 44, height: 44, borderRadius: 22, borderWidth: 3 },
});
