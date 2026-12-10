import { router, Stack } from 'expo-router';
import { View } from 'react-native';

import { Spacing } from '@/constants/theme';

import { AppText, LinkButton, StepsBar } from './primitives';

/** Cabeçalho comum dos passos do cadastro: "Cancelar", barra de passos, título. */
export function RegistrationHeader({ step, title, eyebrow }: { step: number; title: string; eyebrow?: string }) {
  return (
    <View style={{ marginTop: Spacing.one }}>
      <Stack.Screen
        options={{
          headerLeft: step === 1 ? () => <LinkButton title="Cancelar" onPress={() => router.dismissTo('/')} /> : undefined,
        }}
      />
      <StepsBar step={step} total={3} />
      <AppText variant="small" color="textSecondary">
        Passo {step} de 3{eyebrow ? ` · ${eyebrow}` : ''}
      </AppText>
      <AppText variant="heading" style={{ fontSize: 26, lineHeight: 32, marginTop: Spacing.one }} accessibilityRole="header">
        {title}
      </AppText>
    </View>
  );
}
