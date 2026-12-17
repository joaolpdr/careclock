import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { db } from '@/db/client';
import type { SyncEventRow } from '@/db/schema';
import { dismissSyncEvent } from '@/sync/events';

import { Icon } from './icon';
import { AppText, Card, LinkButton } from './primitives';
import { syncNoticeCopy, type SyncNoticeNames } from './sync-notice-copy';

/** Aviso da sincronização na tela Atenção (`sync_events`), com o botão de dispensar. */
export function SyncNoticeCard({ event, names }: { event: SyncEventRow; names: SyncNoticeNames }) {
  const copy = syncNoticeCopy(event, names);
  return (
    <Card accessibilityLabel={`${copy.title}. ${copy.text}`}>
      <View style={styles.status}>
        <Icon name="warning" size={16} color={copy.tone} />
        <AppText variant="smallStrong" color={copy.tone} style={{ flex: 1 }}>
          {copy.title}
        </AppText>
      </View>
      <AppText variant="small" color="textSecondary">
        {copy.text}
      </AppText>
      <View style={styles.action}>
        <LinkButton title="Entendi, dispensar" onPress={() => dismissSyncEvent(db, event.id)} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: Spacing.one },
  action: { flexDirection: 'row', marginTop: Spacing.one },
});
