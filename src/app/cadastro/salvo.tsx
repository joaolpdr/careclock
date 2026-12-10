import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useMedication, useProfiles } from '@/data/hooks';
import { scheduleFromRow } from '@/db/mappers';
import { useTheme } from '@/hooks/use-theme';
import { formatDose, formatSchedule } from '@/lib/format';
import { profileLabel } from '@/ui/profile-filter';
import { AppText, Button, Card, Screen } from '@/ui/primitives';

/**
 * T8 (parte 1) — Remédio salvo. O pedido de permissão de notificação "no contexto"
 * entra no Milestone 4, junto com os lembretes.
 */
export default function SavedScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const med = useMedication(Number(id));
  const profile = useProfiles().find((p) => p.id === med?.profileId);
  if (!med) return null;
  const who = profile?.isOwner ? 'você' : profileLabel(profile);

  return (
    <Screen
      scroll={false}
      edges={['top', 'bottom', 'left', 'right']}
      contentStyle={{ justifyContent: 'center' }}
      footer={
        <>
          <Button title="Pronto" onPress={() => router.dismissTo('/remedios')} />
          <Button
            title="Cadastrar outro remédio"
            variant="ghost"
            onPress={() => router.replace({ pathname: '/cadastro', params: profile ? { pessoa: String(profile.id) } : {} })}
          />
        </>
      }>
      <View style={styles.center}>
        <View style={[styles.check, { backgroundColor: theme.brand }]}>
          <Text style={[styles.checkText, { color: theme.onBrand }]}>✓</Text>
        </View>
        <AppText variant="small" color="textSecondary">
          Salvo para {who}
        </AppText>
        <AppText variant="heading" style={{ textAlign: 'center' }} accessibilityRole="header">
          {[med.name, med.strength].filter(Boolean).join(' ')} está na lista
        </AppText>
      </View>
      <Card style={{ marginTop: Spacing.four }}>
        <AppText>
          ⏰ {formatDose(med.doseAmount, med.unit)} · {formatSchedule(scheduleFromRow(med))}
        </AppText>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: Spacing.two },
  check: { width: 88, height: 88, borderRadius: 26, alignItems: 'center', justifyContent: 'center', marginBottom: Spacing.two },
  checkText: { fontSize: 44, fontWeight: '800' },
});
