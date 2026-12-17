import { router } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { MinTouch, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { Icon } from './icon';
import { AppText } from './primitives';

/**
 * Entrada discreta para a central de alertas (T13). Some quando não há nada a resolver.
 * Cartão padrão: a cor fica só no ícone, para não competir com o marca-texto da próxima dose.
 */
export function AlertEntry({ count }: { count: number }) {
  const theme = useTheme();
  if (count <= 0) return null;
  const label = count === 1 ? '1 aviso para ver' : `${count} avisos para ver`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Abre receitas, estoque e pendências"
      onPress={() => router.push('/alertas')}
      style={({ pressed }) => [styles.entry, { backgroundColor: theme.surface, borderColor: theme.border }, pressed && styles.pressed]}>
      <Icon name="warning" size={17} color="warn" />
      <AppText variant="smallStrong" style={{ flex: 1 }}>
        {label}
      </AppText>
      <Icon name="chevron" size={13} color="textSecondary" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: MinTouch,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  pressed: { transform: [{ scale: 0.98 }] },
});
