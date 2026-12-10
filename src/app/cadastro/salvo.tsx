import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useMedication, useProfiles } from '@/data/hooks';
import { scheduleFromRow } from '@/db/mappers';
import { formatDose, formatSchedule, formatTime } from '@/lib/format';
import { successBuzz } from '@/lib/haptics';
import { FridgeChart } from '@/ui/fridge-chart';
import { profileLabel } from '@/ui/profile-filter';
import { AppText, Button, Card, Screen } from '@/ui/primitives';

/**
 * T8 (parte 1) — Remédio salvo. O pedido de permissão de notificação "no contexto"
 * entra no Milestone 4, junto com os lembretes.
 */
export default function SavedScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const med = useMedication(Number(id));
  const profile = useProfiles().find((p) => p.id === med?.profileId);
  useEffect(successBuzz, []);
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
        {/* A nova linha aparece no quadro, marcada com o marca-texto. */}
        <FridgeChart
          title={profile?.isOwner ? 'Seu quadro' : `Quadro de ${who}`}
          lines={[{ time: formatTime(med.startsAt), text: [med.name, med.strength].filter(Boolean).join(' '), next: true }]}
          style={styles.chart}
        />
        <AppText variant="title" style={{ textAlign: 'center' }} accessibilityRole="header">
          Está no quadro
        </AppText>
        <AppText color="textSecondary" style={{ textAlign: 'center' }}>
          Salvo para {who}. A 1ª dose aparece em Hoje.
        </AppText>
      </View>
      <Card style={{ marginTop: Spacing.four }}>
        <AppText>
          {formatDose(med.doseAmount, med.unit)} · {formatSchedule(scheduleFromRow(med))}
        </AppText>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: Spacing.two },
  chart: { alignSelf: 'stretch', marginBottom: Spacing.four, marginHorizontal: Spacing.three },
});
