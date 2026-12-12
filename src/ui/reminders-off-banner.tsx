import { Linking } from 'react-native';

import { requestPermission, useNotificationPermission } from '@/notifications/permission';

import { Button, Notice } from './primitives';

/** T25 — Aviso no topo de Hoje enquanto os lembretes estiverem desligados (US-15). */
export function RemindersOffBanner() {
  const status = useNotificationPermission();
  if (status === 'denied') {
    return (
      <Notice
        icon="bellOff"
        tone="danger"
        title="Os lembretes estão desligados"
        text="Sem notificações, o CareClock não avisa na hora da dose.">
        <Button title="Ligar nos ajustes do celular" compact style={{ alignSelf: 'flex-start', marginTop: 8 }} onPress={() => Linking.openSettings()} />
      </Notice>
    );
  }
  if (status === 'undetermined') {
    return (
      <Notice icon="alarm" tone="warn" title="Quer ser avisado na hora da dose?" text="Ative os lembretes. Funcionam mesmo com o app fechado.">
        <Button title="Ativar lembretes" compact style={{ alignSelf: 'flex-start', marginTop: 8 }} onPress={() => requestPermission()} />
      </Notice>
    );
  }
  return null;
}
