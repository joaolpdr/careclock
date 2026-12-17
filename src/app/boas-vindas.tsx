import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CLEANUP_KEY, useAccount } from '@/account';
import { ProfileColors, Spacing } from '@/constants/theme';
import { db, repositories } from '@/db/client';
import { SettingKeys } from '@/db/repositories/settings';
import { useSettingValue } from '@/data/hooks';
import { FridgeChart } from '@/ui/fridge-chart';
import { Icon, type IconName } from '@/ui/icon';
import { AppText, Button, Checkbox, Field, LinkButton, Notice, Screen, TextField } from '@/ui/primitives';

const BENEFITS: { icon: IconName; text: string }[] = [
  { icon: 'alarm', text: 'Avisa na hora da dose, sua e de quem você cuida.' },
  { icon: 'prescription', text: 'Lembra da receita antes de ela vencer.' },
  { icon: 'trip', text: 'Calcula quantos comprimidos levar na viagem.' },
];

/** Exemplo do quadro na abertura: mostra o produto em vez de um logo genérico. */
const SAMPLE = [
  { time: '08:00', text: 'Losartana · Mãe', done: true },
  { time: '14:00', text: 'Amoxicilina · Filha', next: true },
  { time: '22:00', text: 'Clonazepam · Você' },
];

/** T7 — Boas-vindas e consentimento (US-01, US-40). */
export default function WelcomeScreen() {
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accountHint, setAccountHint] = useState<string | null>(null);
  const account = useAccount();
  const signedIn = account.status === 'signed_in' ? account : null;
  const downloading = signedIn?.sync.state === 'syncing';
  // Saída anterior em que fotos ou lembretes não puderam ser apagados: o app tenta de novo a cada abertura.
  const cleanupPending = useSettingValue(CLEANUP_KEY);

  /** "Já tenho conta": vale o mesmo consentimento; o onboarding termina sozinho quando o titular chega da conta. */
  const openAccount = () => {
    if (!consent) return setAccountHint('Marque a autorização acima para entrar na sua conta.');
    try {
      repositories.settings.set(SettingKeys.healthDataConsentAt, new Date().toISOString());
      router.push('/conta');
    } catch {
      setAccountHint('Não foi possível continuar. Tente de novo.');
    }
  };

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
          {!name.trim() || !consent ? (
            <AppText variant="small" color="textSecondary" style={styles.center} accessibilityLiveRegion="polite">
              {!name.trim() ? 'Digite seu nome para começar' : 'Marque a autorização para começar'}
            </AppText>
          ) : null}
          <Button title="Começar" disabled={!consent || !name.trim()} onPress={start} />
          <AppText variant="small" color="textSecondary" style={styles.center}>
            Você pode retirar o consentimento em Ajustes. O CareClock não substitui orientação médica.
          </AppText>
        </>
      }>
      <FridgeChart title="Remédios da família" lines={SAMPLE} style={styles.chart} />

      <View style={styles.hero}>
        <AppText variant="display" accessibilityRole="header">
          CareClock
        </AppText>
        <AppText variant="subheading" color="textSecondary">
          O quadro de remédios da geladeira, agora no bolso.
        </AppText>
      </View>

      <View style={{ gap: Spacing.two, marginTop: Spacing.two }}>
        {BENEFITS.map((b) => (
          <View key={b.icon} style={styles.benefit}>
            <Icon name={b.icon} size={18} color="brand" />
            <AppText style={{ flex: 1 }}>{b.text}</AppText>
          </View>
        ))}
      </View>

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
        <Checkbox
          checked={consent}
          onToggle={() => {
            setConsent((c) => !c);
            setAccountHint(null);
          }}>
          <AppText variant="small">
            Autorizo o CareClock a guardar <AppText variant="smallStrong">dados de saúde</AppText> (remédios, doses e
            receitas) meus e de quem eu cadastrar, só para lembretes e avisos. Os dados ficam neste celular.
          </AppText>
        </Checkbox>
      </View>

      {cleanupPending ? (
        <Notice
          icon="warning"
          tone="warn"
          title="Ainda falta apagar alguns arquivos"
          text="Os dados da conta anterior saíram do app, mas algumas fotos de receitas ou lembretes ainda não. O app tenta de novo sempre que abrir."
        />
      ) : null}

      {signedIn ? (
        <Notice
          icon={downloading ? 'download' : 'person'}
          tone="brand"
          title={downloading ? 'Trazendo os dados da conta…' : `Você entrou como ${signedIn.email}`}
          text={
            downloading
              ? 'Pode levar alguns segundos. O app abre sozinho quando terminar.'
              : 'A conta ainda não tem o seu cadastro. Diga como podemos te chamar e toque em Começar.'
          }
        />
      ) : account.status !== 'unavailable' ? (
        <View style={styles.account}>
          <LinkButton title="Já tenho conta" onPress={openAccount} />
          {accountHint ? (
            <AppText variant="small" color="textSecondary" accessibilityLiveRegion="polite" style={styles.center}>
              {accountHint}
            </AppText>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center', marginTop: Spacing.one },
  chart: { marginTop: Spacing.five, marginHorizontal: Spacing.three },
  hero: { paddingTop: Spacing.five, gap: Spacing.one },
  benefit: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  account: { alignItems: 'center', marginTop: Spacing.three },
});
