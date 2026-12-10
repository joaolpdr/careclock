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

import { MaxContentWidth, MinTouch, Radius, Spacing, type ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { initial } from '@/lib/format';

// ---------------------------------------------------------------- Texto

type TextVariant = 'title' | 'heading' | 'subheading' | 'body' | 'bodyStrong' | 'small' | 'smallStrong' | 'eyebrow';

const textVariants: Record<TextVariant, TextStyle> = {
  title: { fontSize: 30, fontWeight: '700', letterSpacing: -0.5, lineHeight: 36 },
  heading: { fontSize: 22, fontWeight: '700', letterSpacing: -0.2, lineHeight: 28 },
  subheading: { fontSize: 17, fontWeight: '600', lineHeight: 23 },
  body: { fontSize: 17, lineHeight: 23 },
  bodyStrong: { fontSize: 17, fontWeight: '600', lineHeight: 23 },
  small: { fontSize: 15, lineHeight: 20 },
  smallStrong: { fontSize: 15, fontWeight: '600', lineHeight: 20 },
  eyebrow: { fontSize: 14, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', lineHeight: 18 },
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
        : { backgroundColor: theme.backgroundElement };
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
  const { bg, fg } = palette[variant];
  const isDisabled = disabled || loading;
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
        isDisabled && styles.disabled,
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
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [
        styles.chip,
        avatar ? { paddingLeft: 6 } : null,
        {
          backgroundColor: selected ? theme.brandSoft : theme.backgroundElement,
          borderColor: selected ? theme.brand : 'transparent',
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

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  const theme = useTheme();
  const tones: Record<BadgeTone, { bg: string; fg: string }> = {
    neutral: { bg: theme.background, fg: theme.textSecondary },
    brand: { bg: theme.brandSoft, fg: theme.brandStrong },
    info: { bg: theme.infoSoft, fg: theme.info },
    warn: { bg: theme.warnSoft, fg: theme.warn },
    danger: { bg: theme.dangerSoft, fg: theme.danger },
    controlled: { bg: theme.controlledSoft, fg: theme.controlled },
  };
  const { bg, fg } = tones[tone];
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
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
      <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: size * 0.42 }}>{initial(name)}</Text>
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
          { borderColor: error ? theme.danger : theme.border, color: theme.text, backgroundColor: theme.background },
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
            onPress={() => onChange(option.value)}
            style={[styles.segment, on && { backgroundColor: theme.background, ...styles.segmentOn }]}>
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
        <Text style={[styles.stepperSign, { color: theme.brand }]}>−</Text>
      </Pressable>
      <AppText variant="bodyStrong" style={{ flex: 1, textAlign: 'center' }}>
        {label}
      </AppText>
      <Pressable onPress={onIncrement} accessibilityLabel="Aumentar" style={[styles.stepperButton, { backgroundColor: theme.backgroundElement }]}>
        <Text style={[styles.stepperSign, { color: theme.brand }]}>＋</Text>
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
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      style={({ pressed }) => [
        styles.option,
        { borderColor: selected ? theme.brand : theme.border, backgroundColor: selected ? theme.brandSoft : 'transparent' },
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
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      style={[
        styles.option,
        { borderColor: checked ? theme.brand : theme.border, backgroundColor: checked ? theme.brandSoft : 'transparent' },
      ]}>
      <View style={[styles.checkbox, { borderColor: checked ? theme.brand : theme.textSecondary, backgroundColor: checked ? theme.brand : 'transparent' }]}>
        {checked ? <Text style={{ color: theme.onBrand, fontWeight: '800' }}>✓</Text> : null}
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
  return <View style={[styles.list, { backgroundColor: theme.backgroundElement }]}>{children}</View>;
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
      {onPress && !danger ? <AppText color="textSecondary">›</AppText> : null}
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

export function Notice({ icon, title, text, tone = 'info', children }: { icon?: string; title: string; text?: string; tone?: NoticeTone; children?: ReactNode }) {
  const theme = useTheme();
  const bg = { info: theme.infoSoft, warn: theme.warnSoft, danger: theme.dangerSoft, brand: theme.brandSoft }[tone];
  return (
    <View style={[styles.notice, { backgroundColor: bg }]} accessibilityRole="summary">
      {icon ? <Text style={styles.noticeIcon}>{icon}</Text> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="bodyStrong">{title}</AppText>
        {text ? <AppText variant="small">{text}</AppText> : null}
        {children}
      </View>
    </View>
  );
}

export function EmptyState({ icon, title, text, children }: { icon: string; title: string; text: string; children?: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: theme.brandSoft }]}>
        <Text style={{ fontSize: 44 }}>{icon}</Text>
      </View>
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
  content: { paddingHorizontal: Spacing.four - 4, paddingBottom: Spacing.five, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  footer: { paddingHorizontal: Spacing.four - 4, paddingTop: 12, paddingBottom: Spacing.three, borderTopWidth: 1, gap: Spacing.one },
  card: { borderRadius: Radius.md, padding: Spacing.three },
  sectionTitle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: Spacing.four, marginBottom: 10 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 },
  button: { minHeight: 54, borderRadius: Radius.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.two, paddingHorizontal: Spacing.four },
  buttonCompact: { minHeight: MinTouch - 4, paddingHorizontal: Spacing.three },
  buttonText: { fontSize: 17, fontWeight: '700' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 44, paddingHorizontal: Spacing.three, borderRadius: 22, borderWidth: 2 },
  chipGroup: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chipScroller: { marginHorizontal: -(Spacing.four - 4), flexGrow: 0 },
  badge: { minHeight: 28, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 14, justifyContent: 'center' },
  badgeText: { fontSize: 14, fontWeight: '600' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: Spacing.two },
  field: { marginTop: 18 },
  input: { minHeight: 52, borderRadius: Radius.sm, borderWidth: 1.5, paddingHorizontal: 14, fontSize: 17 },
  segmented: { flexDirection: 'row', borderRadius: 14, padding: 4 },
  segment: { flex: 1, minHeight: 46, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: Spacing.one },
  segmentOn: { shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: Radius.sm, overflow: 'hidden', minHeight: 52 },
  stepperButton: { width: 56, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  stepperSign: { fontSize: 24, fontWeight: '700' },
  option: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', borderWidth: 2, borderRadius: Radius.md, padding: 14, marginTop: Spacing.two },
  radio: { width: 22, height: 22, borderRadius: 11, marginTop: 1 },
  checkbox: { width: 26, height: 26, borderRadius: 7, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  steps: { flexDirection: 'row', gap: 6, marginVertical: Spacing.one },
  stepBar: { flex: 1, height: 5, borderRadius: 3 },
  list: { borderRadius: Radius.md, paddingHorizontal: Spacing.three },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10 },
  notice: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', borderRadius: Radius.md, paddingHorizontal: Spacing.three, paddingVertical: 14, marginTop: Spacing.two },
  noticeIcon: { fontSize: 20, marginTop: 1 },
  empty: { alignItems: 'center', paddingTop: 36, paddingHorizontal: 12 },
  emptyIcon: { width: 96, height: 96, borderRadius: 30, alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
});
