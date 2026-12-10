import * as Haptics from 'expo-haptics';

/**
 * Vibração só nos momentos que significam algo (escolher uma opção, salvar com sucesso).
 * Falhar em silêncio é aceitável: o háptico é um reforço, nunca a única confirmação.
 */
export function selectionTick() {
  Haptics.selectionAsync().catch(() => {});
}

export function successBuzz() {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}
