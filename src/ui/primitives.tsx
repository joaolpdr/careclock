import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { Fonts, MaxContentWidth, MinTouch, Radius, Spacing, type ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { initial } from '@/lib/format';
import { selectionTick } from '@/lib/haptics';

import { Icon, type IconName } from './icon';

// ---------------------------------------------------------------- Texto

type TextVariant = 'display' | 'title' | 'heading' | 'subheading' | 'body' | 'bodyStrong' | 'small' | 'smallStrong' | 'eyebrow' | 'time';

const rounded = Fonts?.rounded;

const textVariants: Record<TextVariant, TextStyle> = {
  // SF Rounded nos títulos e números: amigável sem deixar de ser nativo. Tracking negativo só no texto grande.
  display: { fontFamily: rounded, fontSize: 34, fontWeight: '800', letterSpacing: -0.8, lineHeight: 38 },
  title: { fontFamily: rounded, fontSize: 30, fontWeight: '800', letterSpacing: -0.6, lineHeight: 35 },
  heading: { fontFamily: rounded, fontSize: 22, fontWeight: '700', letterSpacing: -0.3, lineHeight: 27 },
  subheading: { fontSize: 17, fontWeight: '600', lineHeight: 23 },
  body: { fontSize: 17, lineHeight: 23 },
  bodyStrong: { fontSize: 17, fontWeight: '600', lineHeight: 23 },
  small: { fontSize: 15, lineHeight: 20 },
  smallStrong: { fontSize: 15, fontWeight: '600', lineHeight: 20 },
  eyebrow: { fontFamily: rounded, fontSize: 15, fontWeight: '700', lineHeight: 20 },
  time: { fontFamily: rounded, fontSize: 22, fontWeight: '700', letterSpacing: -0.4, lineHeight: 26, fontVariant: ['tabular-nums'] },
};

export function AppText({
  variant = 'body',
  color = 'text',
  style,
  ...rest
}: TextProps & { variant?: TextVariant; color?: ThemeColor }) {
  const theme = useTheme();
  return <Text {...rest} style={[textVariants[variant], { color: theme[color] }, style]} />;
}

// ---------------------------------------------------------------- Layout

export function Screen({
  children,
  scroll = true,
  footer,
  edges = ['top', 'left', 'right'],
  contentStyle,
}: {
  children: ReactNode;
  scroll?: boolean;
  footer?: ReactNode;
  edges?: Edge[];
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const body = scroll ? (
    <ScrollView
      contentContainerStyle={[styles.content, contentStyle]}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic">
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.content, { flex: 1 }, contentStyle]}>{children}</View>
  );
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: theme.background }}>
      {body}
      {footer ? (
        <View style={[styles.footer, { borderTopColor: theme.backgroundElement, backgroundColor: theme.background }]}>
          {footer}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

/**
 * O único título de cada tela: grande, à esquerda, no conteúdo. A barra de cima só navega (voltar/fechar).
 * `eyebrow` vai acima (data, pessoa); `subtitle`, abaixo; `trailing`, à direita do título.
 */
export function ScreenTitle({
  title,
  eyebrow,
  subtitle,
  trailing,
}: {
  title: ReactNode;
  eyebrow?: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <View style={styles.screenTitle}>
      {typeof eyebrow === 'string' ? (
        <AppText variant="eyebrow" color="textSecondary">
          {eyebrow}
        </AppText>
      ) : (
        eyebrow
      )}
      <View style={styles.screenTitleRow}>
        <View style={{ flex: 1 }}>
          {typeof title === 'string' ? (
            <AppText variant="title" accessibilityRole="header">
              {title}
            </AppText>
          ) : (
            title
          )}
        </View>
        {trailing}
      </View>
      {typeof subtitle === 'string' ? (
        <AppText color="textSecondary">{subtitle}</AppText>
      ) : (
        subtitle
      )}
    </View>
  );
}

/**
 * Traço de marca-texto atrás de um texto curto. É a assinatura visual do app: amarelo só para
 * o número que importa na tela (próxima dose, até quando o estoque dura, data da viagem). Um por tela.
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

export function Card({
  children,
  style,
  onPress,
  accessibilityLabel,
  tone = 'element',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
  tone?: 'element' | 'outline' | 'selected';
}) {
  const theme = useTheme();
  const toneStyle: ViewStyle =
    tone === 'outline'
      ? { borderWidth: 2, borderColor: theme.border, backgroundColor: theme.background }
      : tone === 'selected'
        ? { borderWidth: 2, borderColor: theme.brand, backgroundColor: theme.brandSoft }
        : { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border, backgroundColor: theme.surface, ...styles.paper };
  if (!onPress) return <View style={[styles.card, toneStyle, style]}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.card, toneStyle, pressed && styles.pressed, style]}>
      {children}
    </Pressable>
  );
}

export function SectionTitle({ title, trailing }: { title: string; trailing?: ReactNode }) {
  return (
    <View style={styles.sectionTitle}>
      <AppText variant="heading" accessibilityRole="header">
        {title}
      </AppText>
      {typeof trailing === 'string' ? <AppText color="textSecondary">{trailing}</AppText> : trailing}
    </View>
  );
}

export function Row({ children, gap = Spacing.two, style }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

// ---------------------------------------------------------------- Botões

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerGhost';

export function Button({
  title,
  variant = 'primary',
  icon,
  loading,
  disabled,
  style,
  compact,
  ...rest
}: Omit<PressableProps, 'children' | 'style'> & {
  title: string;
  variant?: ButtonVariant;
  icon?: ReactNode;
  loading?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const palette: Record<ButtonVariant, { bg: string; fg: string }> = {
    primary: { bg: theme.brand, fg: theme.onBrand },
    secondary: { bg: theme.backgroundElement, fg: theme.text },
    ghost: { bg: 'transparent', fg: theme.brand },
    danger: { bg: theme.danger, fg: '#FFFFFF' },
    dangerGhost: { bg: 'transparent', fg: theme.danger },
  };
  const isDisabled = disabled || loading;
  // Desativado não fica "apagado": vira cinza com texto legível (verde claro com branco parecia quebrado).
  const solid = variant === 'primary' || variant === 'danger';
  const { bg, fg } = disabled && solid ? { bg: theme.backgroundSelected, fg: theme.textSecondary } : palette[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!isDisabled }}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.button,
        compact && styles.buttonCompact,
        { backgroundColor: bg },
        pressed && styles.pressed,
        isDisabled && !(disabled && solid) && styles.disabled,
        style,
      ]}
      {...rest}>
      {loading ? <ActivityIndicator color={fg} /> : icon}
      <Text style={[styles.buttonText, compact && { fontSize: 15 }, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function LinkButton({ title, onPress, color = 'brand' }: { title: string; onPress: () => void; color?: ThemeColor }) {
  return (
    <Pressable accessibilityRole="link" onPress={onPress} hitSlop={12} style={({ pressed }) => [{ paddingVertical: Spacing.two }, pressed && styles.pressed]}>
      <AppText variant="smallStrong" color={color}>
        {title}
      </AppText>
    </Pressable>
  );
}

// ---------------------------------------------------------------- Chips, selos, avatar

export function Chip({
  label,
  selected,
  onPress,
  avatar,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  avatar?: { name: string; color: string | null };
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={
        onPress
          ? () => {
              selectionTick();
              onPress();
            }
          : undefined
      }
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [
        styles.chip,
        avatar ? { paddingLeft: 6 } : null,
        {
          backgroundColor: selected ? theme.brandSoft : theme.surface,
          borderColor: selected ? theme.brand : theme.border,
        },
        pressed && styles.pressed,
      ]}>
      {avatar ? <Avatar name={avatar.name} color={avatar.color} size={32} /> : null}
      <AppText variant="smallStrong" color={selected ? 'brandStrong' : 'text'}>
        {label}
      </AppText>
    </Pressable>
  );
}

export function ChipGroup({ children }: { children: ReactNode }) {
  return <View style={styles.chipGroup}>{children}</View>;
}

export function ChipScroller({ children }: { children: ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroller} contentContainerStyle={{ gap: Spacing.two, paddingHorizontal: Spacing.four }}>
      {children}
    </ScrollView>
  );
}

type BadgeTone = 'neutral' | 'brand' | 'info' | 'warn' | 'danger' | 'controlled';

export function Badge({ label, tone = 'neutral', icon }: { label: string; tone?: BadgeTone; icon?: IconName }) {
  const theme = useTheme();
  const tones: Record<BadgeTone, { bg: string; fg: string }> = {
    neutral: { bg: theme.backgroundElement, fg: theme.textSecondary },
    brand: { bg: theme.brandSoft, fg: theme.brandStrong },
    info: { bg: theme.infoSoft, fg: theme.info },
    warn: { bg: theme.warnSoft, fg: theme.warn },
    danger: { bg: theme.dangerSoft, fg: theme.danger },
    controlled: { bg: theme.controlledSoft, fg: theme.controlled },
  };
  const { bg, fg } = tones[tone];
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      {icon ? <Icon name={icon} size={13} tint={fg} /> : null}
      <Text style={[styles.badgeText, { color: fg }]}>{label}</Text>
    </View>
  );
}

export function Badges({ children }: { children: ReactNode }) {
  return <View style={styles.badges}>{children}</View>;
}

export function Avatar({ name, color, size = 44 }: { name: string; color: string | null; size?: number }) {
  const theme = useTheme();
  return (
    <View
      accessible={false}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color ?? theme.brand,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Text style={{ color: '#FFFFFF', fontFamily: rounded, fontWeight: '800', fontSize: size * 0.44 }}>{initial(name)}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- Formulário

export function Field({ label, hint, children, optional }: { label: string; hint?: string; optional?: boolean; children: ReactNode }) {
  return (
    <View style={styles.field}>
      <AppText variant="smallStrong" style={{ marginBottom: Spacing.two }}>
        {label}
        {optional ? <AppText variant="small" color="textSecondary"> (opcional)</AppText> : null}
      </AppText>
      {children}
      {hint ? (
        <AppText variant="small" color="textSecondary" style={{ marginTop: 6 }}>
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

export function TextField({ error, style, ...rest }: TextInputProps & { error?: string | null }) {
  const theme = useTheme();
  return (
    <View>
      <TextInput
        placeholderTextColor={theme.textSecondary}
        style={[
          styles.input,
          { borderColor: error ? theme.danger : theme.border, color: theme.text, backgroundColor: theme.surface },
          style,
        ]}
        {...rest}
      />
      {error ? (
        <AppText variant="small" color="danger" style={{ marginTop: 6 }} accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} style={[styles.segmented, { backgroundColor: theme.backgroundElement }]}>
      {options.map((option) => {
        const on = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => {
              if (!on) selectionTick();
              onChange(option.value);
            }}
            style={[styles.segment, on && { backgroundColor: theme.surface, ...styles.segmentOn }]}>
            <AppText variant="smallStrong" color={on ? 'text' : 'textSecondary'} style={{ textAlign: 'center' }}>
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Stepper({
  label,
  onDecrement,
  onIncrement,
  accessibilityLabel,
}: {
  label: string;
  onDecrement: () => void;
  onIncrement: () => void;
  accessibilityLabel: string;
}) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ text: label }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'increment' ? onIncrement() : onDecrement())}
      style={[styles.stepper, { borderColor: theme.border }]}>
      <Pressable onPress={onDecrement} accessibilityLabel="Diminuir" style={[styles.stepperButton, { backgroundColor: theme.backgroundElement }]}>
        <Icon name="minus" size={18} color="brand" />
      </Pressable>
      <AppText variant="bodyStrong" style={{ flex: 1, textAlign: 'center' }}>
        {label}
      </AppText>
      <Pressable onPress={onIncrement} accessibilityLabel="Aumentar" style={[styles.stepperButton, { backgroundColor: theme.backgroundElement }]}>
        <Icon name="plus" size={18} color="brand" />
      </Pressable>
    </View>
  );
}

export function OptionRow({
  title,
  subtitle,
  selected,
  onPress,
}: {
  title: string;
  subtitle?: string;
  selected: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => {
        if (!selected) selectionTick();
        onPress();
      }}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      style={({ pressed }) => [
        styles.option,
        { borderColor: selected ? theme.brand : theme.border, backgroundColor: selected ? theme.brandSoft : theme.surface },
        pressed && styles.pressed,
      ]}>
      <View style={[styles.radio, { borderColor: selected ? theme.brand : theme.textSecondary, borderWidth: selected ? 7 : 2 }]} />
      <View style={{ flex: 1 }}>
        <AppText variant="bodyStrong">{title}</AppText>
        {subtitle ? (
          <AppText variant="small" color="textSecondary">
            {subtitle}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

export function Checkbox({ checked, onToggle, children }: { checked: boolean; onToggle: () => void; children: ReactNode }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => {
        selectionTick();
        onToggle();
      }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      style={[
        styles.option,
        { borderColor: checked ? theme.brand : theme.border, backgroundColor: checked ? theme.brandSoft : theme.surface },
      ]}>
      <View style={[styles.checkbox, { borderColor: checked ? theme.brand : theme.textSecondary, backgroundColor: checked ? theme.brand : 'transparent' }]}>
        {checked ? <Icon name="check" size={15} color="onBrand" /> : null}
      </View>
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}

export function StepsBar({ step, total }: { step: number; total: number }) {
  const theme = useTheme();
  return (
    <View style={{ gap: Spacing.one }}>
      <View style={styles.steps} accessible accessibilityLabel={`Passo ${step} de ${total}`}>
        {Array.from({ length: total }, (_, i) => (
          <View key={i} style={[styles.stepBar, { backgroundColor: i < step ? theme.brand : theme.backgroundSelected }]} />
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- Listas, avisos, vazio

export function ListGroup({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.list, styles.paper, { backgroundColor: theme.surface, borderColor: theme.border }]}>{children}</View>;
}

export function ListRow({
  title,
  subtitle,
  value,
  onPress,
  danger,
  last,
  leading,
}: {
  title: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  danger?: boolean;
  last?: boolean;
  leading?: ReactNode;
}) {
  const theme = useTheme();
  const content = (
    <View style={[styles.listRow, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border }]}>
      {leading}
      <View style={{ flex: 1 }}>
        <AppText variant={danger ? 'bodyStrong' : 'body'} color={danger ? 'danger' : 'text'}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="small" color="textSecondary">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {value ? <AppText color="textSecondary">{value}</AppText> : null}
      {onPress && !danger ? <Icon name="chevron" size={13} color="textSecondary" /> : null}
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => pressed && styles.pressed}>
      {content}
    </Pressable>
  );
}

type NoticeTone = 'info' | 'warn' | 'danger' | 'brand';

export function Notice({ icon, title, text, tone = 'info', children }: { icon?: IconName; title: string; text?: string; tone?: NoticeTone; children?: ReactNode }) {
  const theme = useTheme();
  const bg = { info: theme.infoSoft, warn: theme.warnSoft, danger: theme.dangerSoft, brand: theme.brandSoft }[tone];
  const fg = ({ info: 'info', warn: 'warn', danger: 'danger', brand: 'brand' } as const)[tone];
  return (
    <View style={[styles.notice, { backgroundColor: bg }]} accessibilityRole="summary">
      {icon ? (
        <View style={styles.noticeIcon}>
          <Icon name={icon} size={19} color={fg} />
        </View>
      ) : null}
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="bodyStrong">{title}</AppText>
        {text ? <AppText variant="small">{text}</AppText> : null}
        {children}
      </View>
    </View>
  );
}

/** Estado vazio: uma ilustração que mostra o produto (`art`) ou, na falta dela, um símbolo solto — sem azulejo colorido. */
export function EmptyState({ icon, art, title, text, children }: { icon?: IconName; art?: ReactNode; title: string; text: string; children?: ReactNode }) {
  return (
    <View style={styles.empty}>
      {art ?? (icon ? <View style={styles.emptyIcon}><Icon name={icon} size={44} color="textSecondary" /></View> : null)}
      <AppText variant="heading" style={{ textAlign: 'center' }}>
        {title}
      </AppText>
      <AppText color="textSecondary" style={{ textAlign: 'center', marginTop: Spacing.two }}>
        {text}
      </AppText>
      <View style={{ alignSelf: 'stretch', gap: Spacing.two, marginTop: Spacing.four }}>{children}</View>
    </View>
  );
}

export function Loading() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator />
    </View>
  );
}

const styles = StyleSheet.create({
  screenTitle: { marginTop: Spacing.three, marginBottom: Spacing.two, gap: Spacing.one },
  screenTitleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  highlightWrap: { alignSelf: 'flex-start' },
  highlight: { position: 'absolute', left: -5, right: -5, top: '38%', bottom: -1, borderRadius: 3, transform: [{ rotate: '-2deg' }] },
  content: { paddingHorizontal: Spacing.four - 4, paddingBottom: Spacing.five, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  footer: { paddingHorizontal: Spacing.four - 4, paddingTop: 12, paddingBottom: Spacing.three, borderTopWidth: 1, gap: Spacing.one },
  card: { borderRadius: Radius.md, borderCurve: 'continuous', padding: Spacing.three },
  // Papel sobre a mesa: sombra baixa e quente, quase imperceptível.
  paper: { shadowColor: '#5A4630', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  sectionTitle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: Spacing.four, marginBottom: 10 },
  // Feedback no toque: encolhe de leve, como algo físico sendo apertado.
  pressed: { transform: [{ scale: 0.97 }], opacity: 0.92 },
  disabled: { opacity: 0.45 },
  button: { minHeight: 54, borderRadius: Radius.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.two, paddingHorizontal: Spacing.four },
  buttonCompact: { minHeight: MinTouch - 4, paddingHorizontal: Spacing.three },
  buttonText: { fontSize: 17, fontWeight: '700' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 44, paddingHorizontal: Spacing.three, borderRadius: 22, borderWidth: 1.5 },
  chipGroup: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chipScroller: { marginHorizontal: -(Spacing.four - 4), flexGrow: 0 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 28, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 8, borderCurve: 'continuous' },
  badgeText: { fontSize: 14, fontWeight: '600' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: Spacing.two },
  field: { marginTop: 18 },
  input: { minHeight: 52, borderRadius: Radius.sm, borderCurve: 'continuous', borderWidth: 1.5, paddingHorizontal: 14, fontSize: 17 },
  segmented: { flexDirection: 'row', borderRadius: 14, borderCurve: 'continuous', padding: 4 },
  segment: { flex: 1, minHeight: 46, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: Spacing.one },
  segmentOn: { shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: Radius.sm, borderCurve: 'continuous', overflow: 'hidden', minHeight: 52 },
  stepperButton: { width: 56, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  option: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', borderWidth: 1.5, borderRadius: Radius.md, borderCurve: 'continuous', padding: 14, marginTop: Spacing.two },
  radio: { width: 22, height: 22, borderRadius: 11, marginTop: 1 },
  checkbox: { width: 26, height: 26, borderRadius: 7, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  steps: { flexDirection: 'row', gap: 6, marginVertical: Spacing.one },
  stepBar: { flex: 1, height: 5, borderRadius: 3 },
  list: { borderRadius: Radius.md, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: Spacing.three },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10 },
  notice: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', borderRadius: Radius.md, borderCurve: 'continuous', paddingHorizontal: Spacing.three, paddingVertical: 14, marginTop: Spacing.two },
  noticeIcon: { marginTop: 2 },
  empty: { alignItems: 'center', paddingTop: 36, paddingHorizontal: 12 },
  emptyIcon: { marginBottom: 18 },
});
