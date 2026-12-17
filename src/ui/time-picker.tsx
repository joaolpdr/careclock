import DateTimePicker from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { MinTouch, Radius, Spacing } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { formatTime } from '@/lib/format';

import { Icon } from './icon';
import { AppText, Button, LinkButton, Row } from './primitives';

/** "07:30" → hoje às 07:30 (o seletor nativo trabalha com Date). */
function toDate(time: string | null | undefined): Date {
  const d = new Date();
  const [h, m] = (time ?? '08:00').split(':').map(Number);
  d.setHours(Number.isFinite(h) ? h : 8, Number.isFinite(m) ? m : 0, 0, 0);
  return d;
}

/** Roda do relógio do sistema: no iOS fica na tela; no Android abre o diálogo e fecha sozinho. */
function NativeTime({ value, onPick, onDismiss, label }: { value: Date; onPick: (d: Date) => void; onDismiss: () => void; label: string }) {
  const theme = useTheme();
  const scheme = useColorScheme();
  return (
    <DateTimePicker
      value={value}
      mode="time"
      is24Hour
      locale="pt-BR"
      display={Platform.OS === 'ios' ? 'spinner' : 'default'}
      themeVariant={scheme === 'dark' ? 'dark' : 'light'}
      textColor={theme.text}
      accessibilityLabel={label}
      onValueChange={(_, date) => onPick(date)}
      onDismiss={onDismiss}
    />
  );
}

/** Horário escolhido, com um "×" de 44 pt para tirar. */
export function TimePill({ time, onRemove }: { time: string; onRemove: () => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.pill, { backgroundColor: theme.brandSoft }]}>
      <AppText variant="time" color="brandStrong" style={{ fontSize: 17 }}>
        {time}
      </AppText>
      <Pressable
        onPress={onRemove}
        accessibilityRole="button"
        accessibilityLabel={`Remover horário ${time}`}
        style={({ pressed }) => [styles.remove, pressed && { opacity: 0.6 }]}>
        <Icon name="close" size={14} color="brandStrong" />
      </Pressable>
    </View>
  );
}

export function TimePills({ times, onRemove }: { times: string[]; onRemove: (time: string) => void }) {
  return (
    <View style={styles.pills}>
      {times.map((t) => (
        <TimePill key={t} time={t} onRemove={() => onRemove(t)} />
      ))}
    </View>
  );
}

/** "Outro horário": abre o seletor nativo e adiciona a hora escolhida. Nunca se digita hora. */
export function AddTimeButton({ onAdd, title = 'Outro horário' }: { onAdd: (time: string) => void; title?: string }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(() => toDate('07:30'));

  if (!open) {
    return (
      <Button
        title={title}
        variant="secondary"
        compact
        icon={<Icon name="clock" size={16} />}
        style={styles.addButton}
        onPress={() => setOpen(true)}
      />
    );
  }
  if (Platform.OS !== 'ios') {
    return (
      <NativeTime
        value={value}
        label="Escolher horário"
        onPick={(d) => {
          setOpen(false);
          setValue(d);
          onAdd(formatTime(d));
        }}
        onDismiss={() => setOpen(false)}
      />
    );
  }
  return (
    <View style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <NativeTime value={value} label="Escolher horário" onPick={setValue} onDismiss={() => setOpen(false)} />
      <Row style={{ justifyContent: 'space-between' }}>
        <LinkButton title="Cancelar" color="textSecondary" onPress={() => setOpen(false)} />
        <Button
          title={`Adicionar ${formatTime(value)}`}
          variant="secondary"
          compact
          onPress={() => {
            setOpen(false);
            onAdd(formatTime(value));
          }}
        />
      </Row>
    </View>
  );
}

/** Um horário só (ex.: referência do "a cada X horas"): mostra a hora e abre o seletor nativo ao tocar. */
export function TimeField({ value, onChange, accessibilityLabel }: { value: string; onChange: (time: string) => void; accessibilityLabel: string }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityLabel={`${accessibilityLabel}: ${value}`}
        accessibilityHint="Abre o seletor de hora"
        style={({ pressed }) => [
          styles.field,
          { borderColor: open ? theme.brand : theme.border, backgroundColor: theme.surface },
          pressed && { opacity: 0.85 },
        ]}>
        <AppText variant="time" style={{ fontSize: 19 }}>
          {value}
        </AppText>
        <Icon name="clock" size={18} color="textSecondary" />
      </Pressable>
      {open ? (
        Platform.OS === 'ios' ? (
          <View style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <NativeTime value={toDate(value)} label={accessibilityLabel} onPick={(d) => onChange(formatTime(d))} onDismiss={() => setOpen(false)} />
            <View style={{ alignItems: 'flex-end' }}>
              <LinkButton title="Pronto" onPress={() => setOpen(false)} />
            </View>
          </View>
        ) : (
          <NativeTime
            value={toDate(value)}
            label={accessibilityLabel}
            onPick={(d) => {
              setOpen(false);
              onChange(formatTime(d));
            }}
            onDismiss={() => setOpen(false)}
          />
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', minHeight: MinTouch, paddingLeft: 16, borderRadius: 22 },
  remove: { width: MinTouch, height: MinTouch, alignItems: 'center', justifyContent: 'center' },
  addButton: { alignSelf: 'flex-start', marginTop: Spacing.two },
  sheet: { marginTop: Spacing.two, borderRadius: Radius.md, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: Spacing.three, paddingBottom: Spacing.two },
  field: { minHeight: 52, borderRadius: Radius.sm, borderCurve: 'continuous', borderWidth: 1.5, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
