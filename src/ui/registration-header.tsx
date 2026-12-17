import { router, Stack } from 'expo-router';
import { View } from 'react-native';

import { Spacing } from '@/constants/theme';

import { LinkButton, ScreenTitle, StepsBar } from './primitives';

/** Cabeçalho comum dos passos do cadastro: "Cancelar" na barra, barra de passos e o único título da tela. */
export function RegistrationHeader({ step, title, eyebrow }: { step: number; title: string; eyebrow?: string }) {
  return (
    <View style={{ marginTop: Spacing.one }}>
      <Stack.Screen
        options={{
          headerLeft: step === 1 ? () => <LinkButton title="Cancelar" onPress={() => router.dismissTo('/')} /> : undefined,
        }}
      />
      <StepsBar step={step} total={3} />
      <ScreenTitle eyebrow={`Passo ${step} de 3${eyebrow ? ` · ${eyebrow}` : ''}`} title={title} />
    </View>
  );
}
