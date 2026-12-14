import { View } from 'react-native';

import { Spacing } from '@/constants/theme';
import type { CareAlert } from '@/data/alerts';
import { useNow } from '@/data/hooks';
import { useAlerts } from '@/data/use-alerts';
import { AlertCard } from '@/ui/alert-card';
import { AppText, EmptyState, Screen, SectionTitle } from '@/ui/primitives';

/** T13 — Central de alertas: tudo o que pede uma ação, com o caminho direto para resolver (RF-32). */
export default function AlertsScreen() {
  const alerts = useAlerts(useNow());

  if (!alerts.total) {
    return (
      <Screen edges={['left', 'right', 'bottom']}>
        <EmptyState
          icon="check"
          title="Nada pendente"
          text="Quando uma receita estiver para vencer, um remédio para acabar ou uma dose ficar sem registro, aparece aqui."
        />
      </Screen>
    );
  }

  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <AppText color="textSecondary" style={{ marginTop: Spacing.two }}>
        O que precisa de alguma ação sua.
      </AppText>
      <AlertSection title="Receitas" items={alerts.prescriptions} />
      <AlertSection title="Estoque" items={alerts.stock} />
      <AlertSection title="Doses" items={alerts.doses} />
      <AlertSection title="Cadastro incompleto" items={alerts.incomplete} />
      <AlertSection title="Tratamentos terminando" items={alerts.treatments} />
    </Screen>
  );
}

function AlertSection({ title, items }: { title: string; items: CareAlert[] }) {
  if (!items.length) return null;
  return (
    <>
      <SectionTitle title={title} />
      <View style={{ gap: Spacing.two }}>
        {items.map((alert) => (
          <AlertCard key={alert.id} alert={alert} />
        ))}
      </View>
    </>
  );
}
