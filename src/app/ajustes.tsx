import { router } from 'expo-router';
import { View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useOnboardingState } from '@/data/hooks';
import { catalog } from '@/catalog';
import { AppText, ListGroup, ListRow, Screen } from '@/ui/primitives';

/** T18 (parcial) — Ajustes. Avisos, conta e exportação entram nos próximos marcos. */
export default function SettingsScreen() {
  const { owner, consentAt } = useOnboardingState();
  const consentDate = consentAt ? new Date(consentAt).toLocaleDateString('pt-BR') : '—';
  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <AppText variant="eyebrow" color="textSecondary" style={{ marginTop: 20, marginBottom: Spacing.two }}>
        Você
      </AppText>
      <ListGroup>
        <ListRow title="Seu nome" value={owner?.name} onPress={() => owner && router.push(`/dependente/${owner.id}`)} last />
      </ListGroup>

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
