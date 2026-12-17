import { Linking } from 'react-native';

import { requestExactAlarms, requestPermission, useExactAlarms, useNotificationPermission } from '@/notifications/permission';

import { Button, Notice } from './primitives';

/**
 * T25 — Aviso no topo de Hoje enquanto os lembretes estiverem desligados ou sujeitos a atraso (US-15).
 * Dentro de aviso colorido o botão é `secondary`: verde cheio fica para a ação principal da tela (docs/DESIGN.md §3).
 */
export function RemindersOffBanner() {
  const status = useNotificationPermission();
  const exactAlarms = useExactAlarms();
  if (status === 'denied') {
    return (
      <Notice
        icon="bellOff"
        tone="danger"
        title="Os lembretes estão desligados"
        text="Sem notificações, o CareClock não avisa na hora da dose.">
        <Button variant="secondary" title="Ligar nos ajustes do celular" compact style={{ alignSelf: 'flex-start', marginTop: 8 }} onPress={() => Linking.openSettings()} />
      </Notice>
    );
  }
  if (status === 'undetermined') {
    return (
      <Notice icon="alarm" tone="warn" title="Quer ser avisado na hora da dose?" text="Ative os lembretes. Funcionam mesmo com o app fechado.">
        <Button variant="secondary" title="Ativar lembretes" compact style={{ alignSelf: 'flex-start', marginTop: 8 }} onPress={() => requestPermission()} />
      </Notice>
    );
  }
  if (status === 'granted' && !exactAlarms) {
    return (
      <Notice
        icon="alarm"
        tone="warn"
        title="Os lembretes podem atrasar"
        text="O Android só toca na hora certa se você permitir alarmes para o CareClock.">
        <Button variant="secondary" title="Permitir alarmes" compact style={{ alignSelf: 'flex-start', marginTop: 8 }} onPress={() => requestExactAlarms()} />
      </Notice>
    );
  }
  return null;
}
