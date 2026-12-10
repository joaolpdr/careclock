import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useActiveMedications, useProfiles, usePrescriptions } from '@/data/hooks';
import { buildMedicationView, latestPrescriptionByMedication } from '@/data/medication-view';
import { MedicationCard } from '@/ui/medication-card';
import { ProfileFilter, type ProfileFilterValue } from '@/ui/profile-filter';
import { Icon } from '@/ui/icon';
import { AppText, Button, EmptyState, LinkButton, Screen, SectionTitle } from '@/ui/primitives';

/** T2 / T20 — Remédios por pessoa (US-04, US-08, US-24). */
export default function MedicationsScreen() {
  const profiles = useProfiles();
  const meds = useActiveMedications();
  const prescriptions = usePrescriptions();
  const [filter, setFilter] = useState<ProfileFilterValue>('all');

  const views = useMemo(() => {
    const byId = new Map(profiles.map((p) => [p.id, p]));
    const rx = latestPrescriptionByMedication(prescriptions);
    const now = new Date();
    return meds
      .filter((m) => filter === 'all' || m.profileId === filter)
      .map((m) => buildMedicationView(m, byId, rx, now));
  }, [profiles, meds, prescriptions, filter]);

  const selected = filter === 'all' ? undefined : profiles.find((p) => p.id === filter);
  const continuous = views.filter((v) => v.med.treatmentType === 'CONTINUOUS');
  const temporary = views.filter((v) => v.med.treatmentType === 'TEMPORARY');
  const addHref = selected ? `/cadastro?pessoa=${selected.id}` : '/cadastro';
  const showPerson = filter === 'all' && profiles.length > 1;

  return (
    <Screen edges={['top', 'left', 'right']}>
      <AppText variant="title" accessibilityRole="header" style={styles.title}>
        Remédios
      </AppText>
      <ProfileFilter profiles={profiles} value={filter} onChange={setFilter} />

      {views.length === 0 ? (
        <EmptyState
          icon="pill"
          title={selected && !selected.isOwner ? `${selected.name} ainda não tem remédios` : 'Nenhum remédio ainda'}
          text="Cadastre o primeiro para receber os lembretes das doses."
        />
      ) : null}

      {continuous.length ? (
        <>
          <SectionTitle title="Uso contínuo" trailing={String(continuous.length)} />
          <View style={styles.list}>
            {continuous.map((v) => (
              <MedicationCard key={v.med.id} view={v} showPerson={showPerson} />
            ))}
          </View>
        </>
      ) : null}

      {temporary.length ? (
        <>
          <SectionTitle title="Temporários" trailing={String(temporary.length)} />
          <View style={styles.list}>
            {temporary.map((v) => (
              <MedicationCard key={v.med.id} view={v} showPerson={showPerson} />
            ))}
          </View>
        </>
      ) : null}

      {/* Dentro da rolagem: a barra de abas nativa flutua sobre um rodapé fixo. */}
      <Button title="Adicionar remédio" icon={<Icon name="plus" size={18} color="onBrand" />} style={{ marginTop: Spacing.four }} onPress={() => router.push(addHref as '/cadastro')} />
      <View style={{ marginTop: Spacing.two }}>
        <LinkButton
          title="Ver tratamentos encerrados"
          onPress={() =>
            router.push({ pathname: '/remedio/encerrados', params: selected ? { pessoa: String(selected.id) } : {} })
          }
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { marginTop: Spacing.two, marginBottom: Spacing.three },
  list: { gap: 10 },
});
