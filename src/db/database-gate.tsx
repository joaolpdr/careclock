import { useMigrations } from 'drizzle-orm/expo-sqlite/migrator';
import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import migrations from '../../drizzle/migrations';
import { db, expoDb } from './client';
import { protectBeforeMigrating } from './safety-copy';

// Antes do primeiro render: as migrations começam logo depois dele.
protectBeforeMigrating(expoDb, migrations.journal.entries.length);

/** Só renderiza o app depois que as migrations do banco local foram aplicadas. */
export function DatabaseGate({ children }: { children: ReactNode }) {
  const { success, error } = useMigrations(db, migrations);

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>Não foi possível abrir os dados do CareClock</Text>
        <Text>{error.message}</Text>
      </View>
    );
  }

  if (!success) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  return children;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 8 },
  title: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
});
