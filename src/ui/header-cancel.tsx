import { router } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { MinTouch } from '@/constants/theme';

import { AppText } from './primitives';

/** "Cancelar" na barra de cima dos formulários em janela: fecha sem salvar. */
export function HeaderCancel() {
  return (
    <Pressable
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      accessibilityRole="button"
      accessibilityLabel="Cancelar"
      style={({ pressed }) => [styles.button, pressed && { opacity: 0.6 }]}>
      <AppText variant="bodyStrong" color="brand">
        Cancelar
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: MinTouch, justifyContent: 'center', paddingHorizontal: 4 },
});
