import { useMemo } from 'react';
import { View } from 'react-native';

import { Spacing } from '@/constants/theme';
import type { CareAlert } from '@/data/alerts';
import { useMedicationNames, useNow, useProfiles } from '@/data/hooks';
import { useAlerts } from '@/data/use-alerts';
import { AlertCard } from '@/ui/alert-card';
import { EmptyState, Screen, ScreenTitle, SectionTitle } from '@/ui/primitives';
import { SyncNoticeCard } from '@/ui/sync-notice-card';
import type { SyncNoticeNames } from '@/ui/sync-notice-copy';

/** T13 — Central de alertas: tudo o que pede uma ação, com o caminho direto para resolver (RF-32). */
export default function AlertsScreen() {
  const alerts = useAlerts(useNow());
  const names = useSyncNames();

  if (!alerts.total) {
    return (
      <Screen edges={['left', 'right', 'bottom']}>
        <ScreenTitle title="Atenção" />
        <EmptyState
          icon="check"
          title="Nada pendente"
          text="Quando uma receita estiver para vencer, um remédio para acabar, uma dose ficar sem registro ou algo não chegar à conta, aparece aqui."
        />
      </Screen>
    );
  }

  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <ScreenTitle title="Atenção" subtitle="O que precisa de alguma ação sua. Toque no aviso para resolver." />
      {alerts.sync.length ? (
        <>
          <SectionTitle title="Conta e outros celulares" />
          <View style={{ gap: Spacing.two }}>
            {alerts.sync.map((event) => (
              <SyncNoticeCard key={event.id} event={event} names={names} />
            ))}
          </View>
        </>
      ) : null}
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

/** Nomes de remédios e pessoas pelo `uid`, para os avisos da sincronização. */
function useSyncNames(): SyncNoticeNames {
  const meds = useMedicationNames();
  const profiles = useProfiles();
  return useMemo(() => {
    const medNames = new Map(meds.map((m) => [m.uid, m.name]));
    const people = new Map(profiles.map((p) => [p.uid, p.name]));
    return { medication: (uid) => medNames.get(uid), patient: (uid) => people.get(uid) };
  }, [meds, profiles]);
}
