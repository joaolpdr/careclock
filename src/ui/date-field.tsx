import DateTimePicker from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { parseDateBR } from '@/lib/format';

import { Icon } from './icon';
import { AppText, LinkButton, Row } from './primitives';

function toDate(br: string): Date | null {
  const iso = parseDateBR(br);
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  // Meio-dia: longe da meia-noite, o fuso e o horário de verão não mudam o dia.
  return new Date(y, m - 1, d, 12);
}

function toBR(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/**
 * Data escolhida no seletor do sistema, nunca digitada. O valor entra e sai como "dd/mm/aaaa" ("" = sem data).
 * `wheel`: roda de dia, mês e ano, melhor para datas distantes (nascimento); sem ela, calendário do mês.
 */
export function DateField({
  value,
  onChange,
  accessibilityLabel,
  error,
  wheel = false,
  optional = false,
  initial,
  minimumDate,
  maximumDate,
}: {
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  error?: string | null;
  wheel?: boolean;
  /** Mostra "Limpar" quando há data. */
  optional?: boolean;
  /** Onde o seletor abre quando ainda não há data. */
  initial?: Date;
  minimumDate?: Date;
  maximumDate?: Date;
}) {
  const theme = useTheme();
  const scheme = useColorScheme();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(() => new Date());
  const ios = Platform.OS === 'ios';

  const show = () => {
    setPicked(toDate(value) ?? initial ?? new Date());
    setOpen(true);
  };
  const close = () => setOpen(false);

  const picker = (
    <DateTimePicker
      value={picked}
      mode="date"
      locale="pt-BR"
      display={ios ? (wheel ? 'spinner' : 'inline') : wheel ? 'spinner' : 'default'}
      themeVariant={scheme === 'dark' ? 'dark' : 'light'}
      accentColor={theme.brand}
      textColor={wheel ? theme.text : undefined}
      minimumDate={minimumDate}
      maximumDate={maximumDate}
      accessibilityLabel={accessibilityLabel}
      onValueChange={(_, date) => {
        if (ios) return setPicked(date);
        close();
        onChange(toBR(date));
      }}
      onDismiss={close}
    />
  );

  return (
    <View>
      <Pressable
        onPress={show}
        accessibilityRole="button"
        accessibilityLabel={`${accessibilityLabel}: ${value || 'sem data'}`}
        accessibilityHint="Abre o calendário"
        style={({ pressed }) => [
          styles.field,
          { borderColor: error ? theme.danger : theme.border, backgroundColor: theme.surface },
          pressed && { opacity: 0.85 },
        ]}>
        <AppText color={value ? 'text' : 'textSecondary'} style={{ flexShrink: 1 }}>
          {value || 'Escolher'}
        </AppText>
        <Icon name="calendar" size={18} color="textSecondary" />
      </Pressable>
      {error ? (
        <AppText variant="small" color="danger" style={{ marginTop: 6 }} accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
      {open && !ios ? picker : null}
      {ios ? (
        // Em folha própria: o calendário não cabe nos campos de meia largura.
        <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
          <View style={styles.backdrop}>
            <Pressable style={[StyleSheet.absoluteFill, styles.dim]} onPress={close} accessibilityLabel="Fechar sem mudar" accessibilityRole="button" />
            <View style={[styles.card, { backgroundColor: theme.surface }]} accessibilityViewIsModal>
              {open ? picker : null}
              <Row style={{ justifyContent: 'space-between' }}>
                {optional && value ? (
                  <LinkButton title="Limpar" color="textSecondary" onPress={() => { close(); onChange(''); }} />
                ) : (
                  <LinkButton title="Cancelar" color="textSecondary" onPress={close} />
                )}
                <LinkButton title="Pronto" onPress={() => { close(); onChange(toBR(picked)); }} />
              </Row>
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { minHeight: 52, borderRadius: Radius.sm, borderCurve: 'continuous', borderWidth: 1.5, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  backdrop: { flex: 1, justifyContent: 'center', padding: Spacing.three },
  dim: { backgroundColor: 'rgba(0,0,0,0.4)' },
  card: { borderRadius: Radius.md, borderCurve: 'continuous', padding: Spacing.three, width: '100%', maxWidth: 400, alignSelf: 'center' },
});
