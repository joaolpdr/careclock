import { router } from 'expo-router';
import { Linking, Platform, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { MAX_LEAD_DAYS, useDefaultLeadDays } from '@/data/alert-defaults';
import { useLateTolerance, useOnboardingState } from '@/data/hooks';
import { repositories } from '@/db/client';
import { SettingKeys, type SettingKey } from '@/db/repositories/settings';
import { requestExactAlarms, requestPermission, useExactAlarms, useNotificationPermission } from '@/notifications/permission';
import { catalog } from '@/catalog';
import { AppText, ListGroup, ListRow, Screen, Segmented, Stepper } from '@/ui/primitives';

const TOLERANCES = ['15', '30', '60'] as const;

const leadLabel = (days: number) => (days === 0 ? 'No próprio dia' : days === 1 ? '1 dia antes' : `${days} dias antes`);

function saveLeadDays(key: SettingKey, days: number) {
  repositories.settings.set(key, String(Math.min(MAX_LEAD_DAYS, Math.max(0, days))));
}

/** T18 (parcial) — Ajustes. Conta e exportação entram nos próximos marcos. */
export default function SettingsScreen() {
  const { owner, consentAt } = useOnboardingState();
  const consentDate = consentAt ? new Date(consentAt).toLocaleDateString('pt-BR') : '—';
  const tolerance = String(useLateTolerance());
  const permission = useNotificationPermission();
  const exactAlarms = useExactAlarms();
  const { renewalLeadDays, lowStockLeadDays } = useDefaultLeadDays();
  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <AppText variant="eyebrow" color="textSecondary" style={{ marginTop: 20, marginBottom: Spacing.two }}>
        Você
      </AppText>
      <ListGroup>
        <ListRow title="Seu nome" value={owner?.name} onPress={() => owner && router.push(`/dependente/${owner.id}`)} last />
      </ListGroup>

      <AppText variant="eyebrow" color="textSecondary" style={{ marginTop: 20, marginBottom: Spacing.two }}>
        Lembretes
      </AppText>
      <ListGroup>
        <ListRow
          title="Notificações"
          value={permission === 'granted' ? 'Ligadas' : permission === 'denied' ? 'Desligadas' : 'Não ativadas'}
          onPress={permission === 'granted' ? undefined : permission === 'denied' ? () => Linking.openSettings() : () => requestPermission()}
          last={Platform.OS !== 'android'}
        />
        {Platform.OS === 'android' ? (
          <ListRow
            title="Tocar na hora exata"
            value={exactAlarms ? 'Permitido' : 'Não permitido'}
            onPress={exactAlarms ? undefined : () => requestExactAlarms()}
            last
          />
        ) : null}
      </ListGroup>
      <AppText variant="smallStrong" style={{ marginTop: Spacing.three, marginBottom: Spacing.two }}>
        Marcar a dose como atrasada depois de
      </AppText>
      <Segmented
        accessibilityLabel="Tolerância de atraso"
        value={(TOLERANCES as readonly string[]).includes(tolerance) ? tolerance : '30'}
        onChange={(v) => repositories.settings.set(SettingKeys.lateToleranceMinutes, v)}
        options={TOLERANCES.map((t) => ({ value: t, label: t === '60' ? '1 hora' : `${t} min` }))}
      />

      <AppText variant="eyebrow" color="textSecondary" style={{ marginTop: 20, marginBottom: Spacing.two }}>
        Receitas e estoque
      </AppText>
      <AppText variant="small" color="textSecondary">
        Vale para os próximos remédios que você cadastrar. Para mudar um que já existe, abra o remédio e toque em Editar.
      </AppText>
      <AppText variant="smallStrong" style={{ marginTop: Spacing.three, marginBottom: Spacing.two }}>
        Avisar que a receita vai vencer
      </AppText>
      <Stepper
        label={leadLabel(renewalLeadDays)}
        accessibilityLabel="Antecedência padrão do aviso de receita"
        onDecrement={() => saveLeadDays(SettingKeys.defaultRenewalLeadDays, renewalLeadDays - 1)}
        onIncrement={() => saveLeadDays(SettingKeys.defaultRenewalLeadDays, renewalLeadDays + 1)}
      />
      <AppText variant="smallStrong" style={{ marginTop: Spacing.three, marginBottom: Spacing.two }}>
        Avisar que o estoque vai acabar
      </AppText>
      <Stepper
        label={leadLabel(lowStockLeadDays)}
        accessibilityLabel="Antecedência padrão do aviso de estoque"
        onDecrement={() => saveLeadDays(SettingKeys.defaultLowStockLeadDays, lowStockLeadDays - 1)}
        onIncrement={() => saveLeadDays(SettingKeys.defaultLowStockLeadDays, lowStockLeadDays + 1)}
      />

      <AppText variant="eyebrow" color="textSecondary" style={{ marginTop: 20, marginBottom: Spacing.two }}>
        Privacidade e dados
      </AppText>
      <ListGroup>
        <ListRow title="Uso de dados de saúde" subtitle={`Autorizado em ${consentDate}`} />
        <ListRow title="Onde ficam os dados" subtitle="Só neste celular, no banco local do app" last />
      </ListGroup>

      {catalog.isSample ? (
        <View style={{ marginTop: 20 }}>
          <AppText variant="small" color="textSecondary">
            Catálogo de remédios: versão de amostra. A busca e a leitura do código de barras ainda não usam a lista
            oficial da ANVISA.
          </AppText>
        </View>
      ) : null}

      <AppText variant="small" color="textSecondary" style={{ textAlign: 'center', marginTop: Spacing.four }}>
        CareClock 1.0 · não substitui orientação médica
      </AppText>
    </Screen>
  );
}
