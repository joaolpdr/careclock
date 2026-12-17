import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useArchivedMedications, useOnboardingState, useProfiles } from '@/data/hooks';
import { repositories } from '@/db/client';
import { scheduleFromRow } from '@/db/mappers';
import { formatDateBR, formatSchedule } from '@/lib/format';
import { ProfileFilter } from '@/ui/profile-filter';
import { AppText, Badge, Badges, Button, Card, EmptyState, Screen, ScreenTitle } from '@/ui/primitives';

/** "Ana tem 3 tratamentos encerrados." Com zero, quem fala é o estado vazio, sem número. */
function endedSummary(count: number, profile: { isOwner: boolean; name: string } | undefined): string {
  const who = !profile || profile.isOwner ? 'Você tem' : `${profile.name} tem`;
  return `${who} ${count} ${count === 1 ? 'tratamento encerrado' : 'tratamentos encerrados'}.`;
}

/** T34 — Tratamentos encerrados de uma pessoa (US-13). */
export default function EndedScreen() {
  const { pessoa } = useLocalSearchParams<{ pessoa?: string }>();
  const { owner } = useOnboardingState();
  const profiles = useProfiles();
  const [profileId, setProfileId] = useState<number>(pessoa ? Number(pessoa) : (owner?.id ?? 0));
  const meds = useArchivedMedications(profileId);
  const profile = useMemo(() => profiles.find((p) => p.id === profileId), [profiles, profileId]);

  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <ScreenTitle title="Tratamentos encerrados" />
      <ProfileFilter
        profiles={profiles}
        value={profileId}
        onChange={(v) => v !== 'all' && setProfileId(v)}
      />
      {meds.length ? (
        <AppText color="textSecondary" style={{ marginTop: Spacing.three }}>
          {endedSummary(meds.length, profile)} O histórico de cada um fica guardado.
        </AppText>
      ) : null}
      {meds.length === 0 ? <EmptyState icon="archive" title={!profile || profile.isOwner ? 'Nenhum tratamento encerrado' : `${profile.name} não tem tratamentos encerrados`} text="Quando o médico suspender um remédio, encerre o tratamento na tela de edição." /> : null}
      <View style={{ gap: 10, marginTop: Spacing.three }}>
        {meds.map((m) => (
          <Card key={m.id} onPress={() => router.push(`/remedio/${m.id}`)}>
            <AppText variant="subheading">{[m.name, m.strength].filter(Boolean).join(' ')}</AppText>
            <AppText variant="small" color="textSecondary">
              {formatSchedule(scheduleFromRow(m))}
            </AppText>
            <Badges>
              <Badge label={m.endedOn ? `Encerrado em ${formatDateBR(m.endedOn)}` : 'Encerrado'} />
            </Badges>
            <Button title="Retomar" variant="secondary" compact style={{ alignSelf: 'flex-start', marginTop: 12 }} onPress={() => repositories.medications.unarchive(m.id)} />
          </Card>
        ))}
      </View>
    </Screen>
  );
}
