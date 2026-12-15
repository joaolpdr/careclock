import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { prepareSignOut, signOut, useAccount } from '@/account';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { accountErrorText, changes } from '@/ui/account-copy';
import { AppText, Button, Notice } from '@/ui/primitives';

type Check = { state: 'checking' } | { state: 'ready'; unsent: number } | { state: 'unknown' };

/** Folha "Sair da conta" (docs/CONTA.md, item 5): confere o que falta enviar, avisa e apaga este celular. */
export default function SignOutSheet() {
  const theme = useTheme();
  const account = useAccount();
  const [check, setCheck] = useState<Check>({ state: 'checking' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    prepareSignOut()
      .then(({ unsent }) => alive && setCheck({ state: 'ready', unsent }))
      .catch(() => alive && setCheck({ state: 'unknown' }));
    return () => {
      alive = false;
    };
  }, []);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await signOut();
      // Sem titular, o guard do layout raiz volta para as boas-vindas.
    } catch (e) {
      setError(accountErrorText(e));
      setBusy(false);
    }
  };

  const email = account.status === 'signed_in' ? account.email : null;

  return (
    <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: theme.background }]}>
      <AppText variant="title" accessibilityRole="header">
        Sair da conta?
      </AppText>
      <AppText style={{ marginTop: Spacing.two }}>
        Tudo será apagado deste celular: pessoas, remédios, doses, receitas, fotos, viagens e lembretes.
      </AppText>
      <AppText color="textSecondary" style={{ marginTop: Spacing.two }}>
        {email ? `Na conta ${email}, nada muda.` : 'Na conta, nada muda.'} Para ver tudo de novo, é só entrar.
      </AppText>

      {check.state === 'checking' ? (
        <View style={styles.checking} accessible accessibilityLabel="Conferindo se falta enviar alguma alteração">
          <ActivityIndicator />
          <AppText variant="small" color="textSecondary">
            Conferindo se falta enviar algo…
          </AppText>
        </View>
      ) : check.state === 'unknown' ? (
        <Notice
          icon="warning"
          tone="warn"
          title="Não deu para conferir os envios"
          text="Se alguma alteração ainda não foi enviada, ela será perdida."
        />
      ) : check.unsent > 0 ? (
        <Notice
          icon="warning"
          tone="danger"
          title={`${changes(check.unsent)} ainda não ${check.unsent === 1 ? 'foi enviada' : 'foram enviadas'}`}
          text={`Se sair agora, ${check.unsent === 1 ? 'ela será perdida' : 'elas serão perdidas'}. Para não perder, conecte à internet e espere enviar.`}
        />
      ) : (
        <Notice icon="check" tone="brand" title="Tudo já foi enviado" text="Nada se perde ao sair." />
      )}

      <View style={styles.actions}>
        <Button
          title="Sair e apagar deste celular"
          variant="danger"
          loading={busy}
          disabled={check.state === 'checking'}
          onPress={confirm}
        />
        {error ? (
          <AppText variant="small" color="danger" style={styles.center} accessibilityLiveRegion="polite">
            {error}
          </AppText>
        ) : null}
        <Button title="Continuar na conta" variant="ghost" disabled={busy} onPress={() => router.back()} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: Spacing.four - 4, paddingTop: Spacing.four, paddingBottom: Spacing.two },
  checking: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginTop: Spacing.three, minHeight: 44 },
  actions: { gap: Spacing.two, marginTop: Spacing.four },
  center: { textAlign: 'center' },
});
