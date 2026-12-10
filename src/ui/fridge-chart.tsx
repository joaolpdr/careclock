import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { Icon } from './icon';
import { AppText } from './primitives';

/**
 * Traço de marca-texto atrás de um texto curto (ex.: o horário da próxima dose).
 * É a assinatura visual do app: amarelo só para "o que importa agora".
 */
export function Highlight({ children, active = true }: { children: ReactNode; active?: boolean }) {
  const theme = useTheme();
  return (
    <View style={styles.highlightWrap}>
      {active ? <View pointerEvents="none" style={[styles.highlight, { backgroundColor: theme.highlight }]} /> : null}
      {children}
    </View>
  );
}

export type ChartLine = { time: string; text?: string; done?: boolean; next?: boolean };

/**
 * O "quadro da geladeira": uma folha de papel levemente torta com as doses do dia.
 * Usado como ilustração — mostra o que o app faz em vez de um ícone genérico.
 */
export function FridgeChart({ title, lines, style }: { title: string; lines: ChartLine[]; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Ilustração: ${title}`}
      style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }, style]}>
      <View style={[styles.tape, { backgroundColor: theme.highlight }]} />
      <AppText variant="eyebrow" color="textSecondary" style={{ marginBottom: Spacing.two }}>
        {title}
      </AppText>
      {lines.map((line, i) => (
        <View key={`${line.time}-${i}`} style={[styles.line, { borderBottomColor: theme.border }]}>
          <View style={{ width: 64 }}>
            <Highlight active={!!line.next}>
              <AppText variant="time" style={{ fontSize: 18 }}>
                {line.time}
              </AppText>
            </Highlight>
          </View>
          {line.text ? (
            <AppText variant="small" style={{ flex: 1 }} numberOfLines={1}>
              {line.text}
            </AppText>
          ) : (
            <View style={[styles.blank, { borderBottomColor: theme.backgroundSelected }]} />
          )}
          {line.done ? <Icon name="check" size={16} color="brand" /> : <View style={{ width: 16 }} />}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  highlightWrap: { alignSelf: 'flex-start' },
  highlight: {
    position: 'absolute',
    left: -5,
    right: -5,
    top: '38%',
    bottom: -1,
    borderRadius: 3,
    transform: [{ rotate: '-2deg' }],
  },
  sheet: {
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: Spacing.three + 2,
    paddingTop: Spacing.four,
    paddingBottom: Spacing.two,
    transform: [{ rotate: '-1.5deg' }],
    shadowColor: '#5A4630',
    shadowOpacity: 0.12,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  tape: {
    position: 'absolute',
    top: -9,
    alignSelf: 'center',
    width: 72,
    height: 20,
    opacity: 0.75,
    borderRadius: 2,
    transform: [{ rotate: '3deg' }],
  },
  line: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 40, borderBottomWidth: StyleSheet.hairlineWidth },
  blank: { flex: 1, borderBottomWidth: 2, borderStyle: 'dashed', marginTop: 10 },
});
