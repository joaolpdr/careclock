import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { MinTouch, Spacing } from '@/constants/theme';
import { useActiveMedications, useProfiles } from '@/data/hooks';
import { useTheme } from '@/hooks/use-theme';
import { Icon } from '@/ui/icon';
import { AppText, Avatar, Button, Card, Screen } from '@/ui/primitives';

function age(birthDate: string | null): string | null {
  if (!birthDate) return null;
  const [y, m, d] = birthDate.split('-').map(Number);
  const now = new Date();
  let years = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) years--;
  return years >= 0 ? `${years} ${years === 1 ? 'ano' : 'anos'}` : null;
}

/** T5 — Família (US-02, US-03); engrenagem leva aos Ajustes (E3). */
export default function FamilyScreen() {
  const theme = useTheme();
  const profiles = useProfiles();
  const meds = useActiveMedications();

  return (
    <Screen>
      <View style={styles.header}>
        <AppText variant="title" accessibilityRole="header">
          Família
        </AppText>
        <Pressable
          onPress={() => router.push('/ajustes')}
          accessibilityRole="button"
          accessibilityLabel="Ajustes"
          style={[styles.iconButton, { backgroundColor: theme.backgroundElement }]}>
          <SymbolView name={{ ios: 'gearshape', android: 'settings', web: 'settings' }} tintColor={theme.text} size={22} />
        </Pressable>
      </View>
      <AppText color="textSecondary">Gerencie os remédios de quem você cuida.</AppText>

      <View style={{ gap: 10, marginTop: 18 }}>
        {profiles.map((p) => {
          const count = meds.filter((m) => m.profileId === p.id).length;
          const details = [p.relationship, age(p.birthDate), `${count} ${count === 1 ? 'remédio' : 'remédios'}`]
            .filter(Boolean)
            .join(' · ');
          return (
            <Card key={p.id} onPress={() => router.push(`/dependente/${p.id}`)} accessibilityLabel={`${p.name}, ${details}`}>
              <View style={styles.person}>
                <Avatar name={p.name} color={p.color} size={52} />
                <View style={{ flex: 1 }}>
                  <AppText variant="subheading">
                    {p.name}
                    {p.isOwner ? <AppText variant="smallStrong" color="brand">  Você</AppText> : null}
                  </AppText>
                  <AppText variant="small" color="textSecondary">
                    {details}
                  </AppText>
                </View>
                <Icon name="chevron" size={15} color="textSecondary" />
              </View>
            </Card>
          );
        })}
      </View>

      <Button
        title="Adicionar dependente"
        icon={<Icon name="plus" size={18} />}
        variant="secondary"
        style={{ marginTop: Spacing.three }}
        onPress={() => router.push('/dependente/novo')}
      />

      <Card style={{ marginTop: Spacing.four }}>
        <AppText variant="subheading">Seus dados de saúde são protegidos</AppText>
        <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.one }}>
          Por enquanto ficam só neste celular. O CareClock não substitui orientação médica: siga sempre a prescrição.
        </AppText>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: Spacing.two, marginBottom: Spacing.two },
  iconButton: { width: MinTouch, height: MinTouch, borderRadius: MinTouch / 2, alignItems: 'center', justifyContent: 'center' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 14 },
});
