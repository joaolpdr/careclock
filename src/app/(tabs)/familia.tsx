import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { useAccount } from '@/account';
import { MinTouch, Spacing } from '@/constants/theme';
import { useActiveMedications, useProfiles } from '@/data/hooks';
import { useTheme } from '@/hooks/use-theme';
import { Icon } from '@/ui/icon';
import { AppText, Avatar, Button, Card, Screen, ScreenTitle } from '@/ui/primitives';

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
  // Só leitura: o texto sobre onde ficam os dados depende de haver conta aberta.
  const signedIn = useAccount().status === 'signed_in';

  return (
    <Screen>
      <ScreenTitle
        title="Família"
        subtitle="Gerencie os remédios de quem você cuida."
        trailing={
          <Pressable
            onPress={() => router.push('/ajustes')}
            accessibilityRole="button"
            accessibilityLabel="Ajustes"
            style={({ pressed }) => [styles.iconButton, { backgroundColor: theme.backgroundElement }, pressed && styles.pressed]}>
            <SymbolView name={{ ios: 'gearshape', android: 'settings', web: 'settings' }} tintColor={theme.text} size={22} />
          </Pressable>
        }
      />

      <View style={{ gap: 10, marginTop: Spacing.three }}>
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
        icon={<Icon name="plus" size={18} color="onBrand" />}
        style={{ marginTop: Spacing.four }}
        onPress={() => router.push('/dependente/novo')}
      />

      <Card style={{ marginTop: Spacing.four }}>
        <AppText variant="subheading">Seus dados de saúde são protegidos</AppText>
        <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.one }}>
          {signedIn
            ? 'Ficam neste celular e na sua conta, protegidos. Só quem você convidar vê.'
            : 'Ficam só neste celular. Ninguém mais vê.'}{' '}
          O CareClock não substitui orientação médica: siga sempre a prescrição.
        </AppText>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  iconButton: { width: MinTouch, height: MinTouch, borderRadius: MinTouch / 2, alignItems: 'center', justifyContent: 'center' },
  pressed: { transform: [{ scale: 0.97 }], opacity: 0.92 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 14 },
});
