import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useProfiles } from '@/data/hooks';
import { successBuzz } from '@/lib/haptics';
import { Icon } from '@/ui/icon';
import { AppText, Avatar, Button, Screen } from '@/ui/primitives';

/** T26 — Dependente adicionado → 1º remédio (auditoria E2). */
export default function DependentAddedScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const profile = useProfiles().find((p) => String(p.id) === id);
  useEffect(successBuzz, []);
  if (!profile) return null;
  return (
    <Screen
      scroll={false}
      edges={['top', 'bottom', 'left', 'right']}
      contentStyle={{ justifyContent: 'center', alignItems: 'center' }}
      footer={
        <>
          <Button
            title={`Adicionar o 1º remédio de ${profile.name}`}
            icon={<Icon name="plus" size={18} color="onBrand" />}
            onPress={() => router.replace({ pathname: '/cadastro', params: { pessoa: String(profile.id) } })}
          />
          <Button title="Agora não" variant="ghost" onPress={() => router.back()} />
        </>
      }>
      <View style={{ alignItems: 'center', gap: Spacing.three }}>
        <Avatar name={profile.name} color={profile.color} size={96} />
        <AppText variant="title" style={{ textAlign: 'center' }} accessibilityRole="header">
          {profile.name} entrou no quadro da família
        </AppText>
        <AppText color="textSecondary" style={{ textAlign: 'center' }}>
          A linha de {profile.name} ainda está vazia. Com o 1º remédio, os lembretes começam.
        </AppText>
      </View>
    </Screen>
  );
}
