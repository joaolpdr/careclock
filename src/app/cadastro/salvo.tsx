import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useMedication, useProfiles } from '@/data/hooks';
import { scheduleFromRow } from '@/db/mappers';
import { formatDose, formatSchedule, formatTime } from '@/lib/format';
import { successBuzz } from '@/lib/haptics';
import { requestPermission, useNotificationPermission } from '@/notifications/permission';
import { reminderContent } from '@/notifications/reminders';
import { useTheme } from '@/hooks/use-theme';
import { Icon } from '@/ui/icon';
import { FridgeChart } from '@/ui/fridge-chart';
import { profileLabel } from '@/ui/profile-filter';
import { AppText, Button, Card, Screen } from '@/ui/primitives';

/**
 * T8 — Remédio salvo. Se ainda não perguntamos, pede a permissão de notificação aqui, no contexto:
 * a pessoa vê como o lembrete vai aparecer antes de o sistema perguntar (US-15).
 */
export default function SavedScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const med = useMedication(Number(id));
  const profile = useProfiles().find((p) => p.id === med?.profileId);
  const permission = useNotificationPermission();
  useEffect(successBuzz, []);
  if (!med) return null;
  const who = profile?.isOwner ? 'você' : profileLabel(profile);
  const firstTime = formatTime(med.startsAt);
  const ask = permission === 'undetermined';
  const finish = () => router.dismissTo('/remedios');

  return (
    <Screen
      scroll={false}
      edges={['top', 'bottom', 'left', 'right']}
      contentStyle={{ justifyContent: 'center' }}
      footer={
        <>
          {ask ? (
            <>
              <Button
                title="Sim, me avise"
                icon={<Icon name="alarm" size={18} color="onBrand" />}
                onPress={async () => {
                  await requestPermission();
                  finish();
                }}
              />
              <Button title="Agora não" variant="ghost" onPress={finish} />
            </>
          ) : (
            <>
              <Button title="Pronto" onPress={finish} />
              <Button
                title="Cadastrar outro remédio"
                variant="ghost"
                onPress={() => router.replace({ pathname: '/cadastro', params: profile ? { pessoa: String(profile.id) } : {} })}
              />
            </>
          )}
        </>
      }>
      <View style={styles.center}>
        {/* A nova linha aparece no quadro, marcada com o marca-texto. */}
        <FridgeChart
          title={profile?.isOwner ? 'Seu quadro' : `Quadro de ${who}`}
          lines={[{ time: firstTime, text: [med.name, med.strength].filter(Boolean).join(' '), next: true }]}
          style={styles.chart}
        />
        <AppText variant="title" style={{ textAlign: 'center' }} accessibilityRole="header">
          Está no quadro
        </AppText>
        <AppText color="textSecondary" style={{ textAlign: 'center' }}>
          {ask ? `Salvo para ${who}. Quer ser avisado às ${firstTime}?` : `Salvo para ${who}. A 1ª dose aparece em Hoje.`}
        </AppText>
      </View>
      {ask ? (
        <NotificationPreview time={firstTime} {...reminderContent(med, profile)} />
      ) : (
        <Card style={{ marginTop: Spacing.four }}>
          <AppText>
            {formatDose(med.doseAmount, med.unit)} · {formatSchedule(scheduleFromRow(med))}
          </AppText>
        </Card>
      )}
    </Screen>
  );
}

/** Como o lembrete vai aparecer no celular — mostrado antes do pedido do sistema. */
function NotificationPreview({ time, title, body }: { time: string; title: string; body: string }) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`Exemplo de lembrete: ${title}, ${body}`}
      style={[styles.preview, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={styles.previewHead}>
        <View style={[styles.appIcon, { backgroundColor: theme.brand }]}>
          <Icon name="pill" size={13} color="onBrand" />
        </View>
        <AppText variant="small" color="textSecondary" style={{ flex: 1 }}>
          CareClock
        </AppText>
        <AppText variant="small" color="textSecondary">
          {time}
        </AppText>
      </View>
      <AppText variant="bodyStrong">{title}</AppText>
      <AppText variant="small">{body}</AppText>
      <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.two }}>
        Tomei · Lembrar em 10 min · Pular
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { marginTop: Spacing.four, padding: 14, gap: 2, borderRadius: Radius.lg, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth },
  previewHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  appIcon: { width: 22, height: 22, borderRadius: 6, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  center: { alignItems: 'center', gap: Spacing.two },
  chart: { alignSelf: 'stretch', marginBottom: Spacing.four, marginHorizontal: Spacing.three },
});
