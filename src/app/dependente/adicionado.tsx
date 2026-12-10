import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useProfiles } from '@/data/hooks';
import { AppText, Avatar, Button, Screen } from '@/ui/primitives';

/** T26 — Dependente adicionado → 1º remédio (auditoria E2). */
export default function DependentAddedScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const profile = useProfiles().find((p) => String(p.id) === id);
  if (!profile) return null;
  return (
    <Screen
      scroll={false}
      edges={['top', 'bottom', 'left', 'right']}
      contentStyle={{ justifyContent: 'center', alignItems: 'center' }}
      footer={
        <>
          <Button
            title={`＋ Adicionar o 1º remédio de ${profile.name}`}
            onPress={() => router.replace({ pathname: '/cadastro', params: { pessoa: String(profile.id) } })}
          />
          <Button title="Agora não" variant="ghost" onPress={() => router.back()} />
        </>
      }>
      <View style={{ alignItems: 'center', gap: Spacing.three }}>
        <Avatar name={profile.name} color={profile.color} size={96} />
        <AppText variant="heading" style={{ textAlign: 'center' }} accessibilityRole="header">
          {profile.name} já está na família 🎉
        </AppText>
        <AppText color="textSecondary" style={{ textAlign: 'center' }}>
          Agora cadastre o 1º remédio para receber os lembretes.
        </AppText>
      </View>
    </Screen>
  );
}
