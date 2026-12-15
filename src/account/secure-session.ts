import * as SecureStore from 'expo-secure-store';

import { chunkedStore } from './session-store';

/**
 * Chaveiro do aparelho: só depois do primeiro desbloqueio e só NESTE aparelho (não vai para backup nem para outro celular).
 * No Android o expo-secure-store já tira os próprios dados do backup automático.
 */
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  keychainService: 'careclock.conta',
};

export const secureSessionStore = chunkedStore({
  getItem: (key) => SecureStore.getItemAsync(key, OPTIONS),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, OPTIONS),
  removeItem: (key) => SecureStore.deleteItemAsync(key, OPTIONS),
});
