import { Stack, useLocalSearchParams } from 'expo-router';

import { emptyDraft, MedicationDraftProvider } from '@/data/medication-draft';
import { useOnboardingState } from '@/data/hooks';

/** Fluxo de cadastro em 3 passos; o rascunho vive aqui enquanto o fluxo está aberto. */
export default function RegistrationLayout() {
  const { pessoa } = useLocalSearchParams<{ pessoa?: string }>();
  const { owner } = useOnboardingState();
  const profileId = pessoa ? Number(pessoa) : (owner?.id ?? null);
  // A consulta ao vivo do titular chega depois do 1º render: só cria o rascunho com a pessoa já conhecida.
  if (profileId == null) return null;
  return (
    <MedicationDraftProvider initial={emptyDraft(profileId)}>
      <Stack screenOptions={{ headerBackButtonDisplayMode: 'minimal', headerShadowVisible: false, title: '' }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="escanear" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
        <Stack.Screen name="manual" />
        <Stack.Screen name="dose" />
        <Stack.Screen name="receita" />
        <Stack.Screen name="salvo" options={{ headerShown: false, gestureEnabled: false }} />
      </Stack>
    </MedicationDraftProvider>
  );
}
