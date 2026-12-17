import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountError, prepareSignOut, signOut, useAccount } from '@/account';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { accountErrorText, changes } from '@/ui/account-copy';
import { AppText, Button, Notice, ScreenTitle } from '@/ui/primitives';

type Check = { state: 'checking' } | { state: 'ready'; unsent: number; offline: boolean } | { state: 'unknown' };

/** Sem resposta nesse tempo, a folha avisa que não deu para conferir (o envio continua por trás). */
const CHECK_TIMEOUT_MS = 8000;

/** Folha "Sair da conta" (docs/CONTA.md, item 5): confere o que falta enviar, avisa e apaga este celular. */
export default function SignOutSheet() {
  const theme = useTheme();
  const account = useAccount();
  const [check, setCheck] = useState<Check>({ state: 'checking' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Trava contra toque duplo, antes mesmo de o estado `busy` chegar à tela. */
  const leaving = useRef(false);
  const alive = useRef(true);

  /** Confere o que falta enviar. Quem chama mostra "Conferindo…" antes, se precisar. */
  const runCheck = useCallback(() => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      if (alive.current) setCheck({ state: 'unknown' });
    }, CHECK_TIMEOUT_MS);
    prepareSignOut()
      .then(({ unsent, offline }) => !settled && alive.current && setCheck({ state: 'ready', unsent, offline }))
      .catch(() => !settled && alive.current && setCheck({ state: 'unknown' }))
      .finally(() => {
        settled = true;
        clearTimeout(timer);
      });
  }, []);

  useEffect(() => {
    alive.current = true;
    runCheck();
    return () => {
      alive.current = false;
    };
  }, [runCheck]);

  const confirm = async () => {
    if (leaving.current) return;
    leaving.current = true;
    setBusy(true);
    setError(null);
    try {
      await signOut();
      // Sem titular, o guard do layout raiz volta para as boas-vindas.
    } catch (e) {
      leaving.current = false;
      setBusy(false);
      setError(accountErrorText(e));
      // Entrou alteração nova depois da conferência: confere de novo e mostra o número certo.
      if (e instanceof AccountError && e.code === 'unsent_changed') {
        setCheck({ state: 'checking' });
        runCheck();
      }
    }
  };

  const email = account.status === 'signed_in' ? account.email : null;
  // O número acompanha a fila: uma gravação feita com a folha aberta aparece aqui.
  const unsent = check.state === 'ready' ? Math.max(check.unsent, account.status === 'signed_in' ? account.sync.pending : 0) : 0;
  const offline = check.state === 'unknown' || (check.state === 'ready' && check.offline);

  return (
    <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: theme.background }]}>
      <ScreenTitle title="Sair da conta?" />
      <AppText>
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
      ) : unsent > 0 ? (
        <Notice
          icon="warning"
          tone="danger"
          title={`${changes(unsent)} ainda não ${unsent === 1 ? 'foi enviada' : 'foram enviadas'}`}
          text={`Se sair agora, ${unsent === 1 ? 'ela será perdida' : 'elas serão perdidas'}. Para não perder, conecte à internet e espere enviar.`}
        />
      ) : (
        <Notice icon="check" tone="brand" title="Tudo já foi enviado" text="Nada se perde ao sair." />
      )}
      {offline ? (
        <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.two }}>
          Sem internet, este celular sai da conta agora, mas o servidor só fica sabendo depois: o acesso dele é encerrado
          na próxima vez que o app abrir com internet.
        </AppText>
      ) : null}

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
  sheet: { paddingHorizontal: Spacing.four - 4, paddingTop: Spacing.two, paddingBottom: Spacing.two },
  checking: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginTop: Spacing.three, minHeight: 44 },
  actions: { gap: Spacing.two, marginTop: Spacing.four },
  center: { textAlign: 'center' },
});
