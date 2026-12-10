import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ProfileColors, Radius, Spacing } from '@/constants/theme';
import { db, repositories } from '@/db/client';
import { SettingKeys } from '@/db/repositories/settings';
import { useTheme } from '@/hooks/use-theme';
import { AppText, Button, Checkbox, Field, Screen, TextField } from '@/ui/primitives';

const BENEFITS = [
  { icon: '⏰', title: 'Lembrete na hora certa', text: 'Para você e para quem você cuida.' },
  { icon: '📄', title: 'Receita sem susto', text: 'Avisamos antes de a receita vencer.' },
  { icon: '🧳', title: 'Mala pronta', text: 'Calculamos quanto levar na viagem.' },
];

/** T7 — Boas-vindas e consentimento (US-01, US-40). */
export default function WelcomeScreen() {
  const theme = useTheme();
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = () => {
    try {
      db.transaction(() => {
        const owner = repositories.profiles.getOwner();
        if (owner) repositories.profiles.update(owner.id, { name: name.trim() });
        else repositories.profiles.createOwner({ name: name.trim(), color: ProfileColors[0] });
        repositories.settings.set(SettingKeys.healthDataConsentAt, new Date().toISOString());
      });
      // O guard do layout raiz troca para as abas assim que o banco muda.
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível salvar');
    }
  };

  return (
    <Screen
      edges={['top', 'bottom', 'left', 'right']}
      footer={
        <>
          <Button title="Começar" disabled={!consent || !name.trim()} onPress={start} />
          <AppText variant="small" color="textSecondary" style={styles.center}>
            Você pode retirar o consentimento em Ajustes. O CareClock não substitui orientação médica.
          </AppText>
        </>
      }>
      <View style={styles.hero}>
        <View style={[styles.logo, { backgroundColor: theme.brand }]}>
          <Text style={styles.logoText}>⏰</Text>
        </View>
        <AppText variant="title" accessibilityRole="header">
          CareClock
        </AppText>
        <AppText color="textSecondary" style={styles.center}>
          O cuidado com os remédios da família, num só lugar.
        </AppText>
      </View>

      {BENEFITS.map((b) => (
        <View key={b.title} style={styles.benefit}>
          <View style={[styles.benefitIcon, { backgroundColor: theme.brandSoft }]}>
            <Text style={{ fontSize: 20 }}>{b.icon}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <AppText variant="bodyStrong">{b.title}</AppText>
            <AppText variant="small" color="textSecondary">
              {b.text}
            </AppText>
          </View>
        </View>
      ))}

      <Field label="Como podemos te chamar?">
        <TextField
          value={name}
          onChangeText={(v) => {
            setName(v);
            setError(null);
          }}
          placeholder="Seu nome"
          autoCapitalize="words"
          autoComplete="given-name"
          returnKeyType="done"
          accessibilityLabel="Seu nome"
          error={error}
        />
      </Field>

      <View style={{ marginTop: Spacing.three }}>
        <Checkbox checked={consent} onToggle={() => setConsent((c) => !c)}>
          <AppText variant="small">
            Autorizo o CareClock a guardar <AppText variant="smallStrong">dados de saúde</AppText> (remédios, doses e
            receitas) meus e de quem eu cadastrar, só para lembretes e avisos. Os dados ficam neste celular.
          </AppText>
        </Checkbox>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center', marginTop: Spacing.one },
  hero: { alignItems: 'center', paddingTop: Spacing.four, paddingBottom: Spacing.two, gap: Spacing.one },
  logo: { width: 88, height: 88, borderRadius: 26, alignItems: 'center', justifyContent: 'center', marginBottom: Spacing.three },
  logoText: { fontSize: 44 },
  benefit: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 10 },
  benefitIcon: { width: 40, height: 40, borderRadius: Radius.sm + 2, alignItems: 'center', justifyContent: 'center' },
});
