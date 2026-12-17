import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import {
  AccountError,
  cancelLogin,
  confirmLogin,
  sendCode,
  useAccount,
  verifyCode,
  type LoginPlan,
} from "@/account";
import { Spacing } from "@/constants/theme";
import { isOnboardingDone } from "@/data/hooks";
import { successBuzz } from "@/lib/haptics";
import { accountErrorText, medications, people } from "@/ui/account-copy";
import { Icon, type IconName } from "@/ui/icon";
import {
  AppText,
  Button,
  Checkbox,
  Field,
  LinkButton,
  Notice,
  Screen,
  ScreenTitle,
  TextField,
} from "@/ui/primitives";

type Step = "email" | "code" | "plan";

const RESEND_SECONDS = 60;
const CODE_LENGTH = 6;

const BENEFITS: { icon: IconName; title: string; text: string }[] = [
  {
    icon: "people",
    title: "Cuidado compartilhado",
    text: "Outra pessoa da família pode acompanhar as doses com você.",
  },
  {
    icon: "phone",
    title: "Trocou de celular?",
    text: "Seus remédios e o histórico voltam quando você entrar.",
  },
];

/** Texto do aceite (docs/CONTA.md, item 1). Mudou o texto, muda CONSENT_VERSION. */
const SERVER_CONSENT =
  "Entendo que os dados de saúde meus e de quem eu cadastrar ficarão guardados no servidor do CareClock para sincronizar entre celulares e cuidadores.";

const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

/** T38 — Entrar ou criar conta: e-mail → código → confirmação do plano. Abre antes e depois do onboarding. */
export default function AccountScreen() {
  const account = useAccount();
  const params = useLocalSearchParams<{ email?: string }>();
  const confirming = account.status === "confirming" ? account : null;

  const [step, setStep] = useState<Step>(confirming ? "plan" : "email");
  const [email, setEmail] = useState(confirming?.email ?? params.email ?? "");
  const [code, setCode] = useState("");
  const [plan, setPlan] = useState<LoginPlan | null>(confirming?.plan ?? null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [resent, setResent] = useState(false);

  // Sair da tela no meio da confirmação (gesto, botão) desfaz o login sem tocar em dado nenhum.
  const statusRef = useRef(account.status);
  useEffect(() => {
    statusRef.current = account.status;
  }, [account.status]);
  const settledRef = useRef(false);
  useEffect(
    () => () => {
      if (statusRef.current === "confirming" && !settledRef.current)
        cancelLogin().catch(() => {});
    },
    [],
  );

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  // Aberta direto (link, ou o app reaberto aqui), não há para onde voltar: sem titular, "/" está protegida.
  // Lê o banco na hora: depois de baixar ou trocar os dados, o estado da renderização anterior já é velho.
  const close = () =>
    router.canGoBack()
      ? router.back()
      : router.replace(isOnboardingDone() ? "/" : "/boas-vindas");

  const requestCode = async (again = false) => {
    const value = email.trim().toLowerCase();
    if (!looksLikeEmail(value))
      return setError(accountErrorText(new AccountError("invalid_email")));
    setBusy(true);
    setError(null);
    try {
      await sendCode(value);
      setEmail(value);
      setStep("code");
      setResendIn(RESEND_SECONDS);
      setResent(again);
      if (again) setCode("");
    } catch (e) {
      setError(accountErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const checkCode = async (value = code) => {
    if (value.length !== CODE_LENGTH || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await verifyCode(email, value);
      setPlan(next);
      setConsent(false);
      setStep("plan");
    } catch (e) {
      setError(accountErrorText(e));
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!plan || busy) return;
    setBusy(true);
    setError(null);
    try {
      await confirmLogin({ consent: asksConsent(plan) ? consent : false });
      settledRef.current = true;
      successBuzz();
      close();
    } catch (e) {
      setError(accountErrorText(e));
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (step === "plan") {
      settledRef.current = true;
      setBusy(true);
      try {
        await cancelLogin();
      } catch {
        // Cancelar não depende do servidor: mesmo com erro, nada foi sincronizado.
      }
    }
    close();
  };

  const header = (
    <Stack.Screen
      options={{
        // Sem título na barra: o título da tela fica no conteúdo (docs/DESIGN.md, item 1).
        title: "",
        gestureEnabled: step !== "plan",
        headerLeft: () => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              step === "plan" ? "Cancelar e não entrar" : "Fechar"
            }
            onPress={cancel}
            disabled={busy && step === "plan"}
            hitSlop={8}
            style={styles.headerButton}
          >
            <AppText variant="bodyStrong" color="brand">
              Cancelar
            </AppText>
          </Pressable>
        ),
      }}
    />
  );

  if (step === "email") {
    return (
      <Screen
        edges={["left", "right", "bottom"]}
        footer={
          <>
            {!email.trim() ? (
              <MissingHint text="Digite o e-mail para continuar" />
            ) : null}
            <Button
              title="Receber código"
              loading={busy}
              disabled={!email.trim()}
              onPress={() => requestCode()}
            />
          </>
        }
      >
        {header}
        <ScreenTitle
          title="Cuidar junto e não perder nada"
          subtitle="A conta serve para compartilhar o cuidado com outra pessoa e para recuperar os dados num celular novo. Sem conta, o app continua funcionando."
        />
        <View style={styles.benefits}>
          {BENEFITS.map((b) => (
            <View key={b.icon} style={styles.benefit}>
              <Icon name={b.icon} size={20} color="brand" />
              <View style={{ flex: 1 }}>
                <AppText variant="bodyStrong">{b.title}</AppText>
                <AppText variant="small" color="textSecondary">
                  {b.text}
                </AppText>
              </View>
            </View>
          ))}
        </View>
        <Field
          label="Seu e-mail"
          hint="Enviamos um código para você entrar. Não precisa criar senha."
        >
          <TextField
            value={email}
            onChangeText={(v) => {
              setEmail(v);
              setError(null);
            }}
            placeholder="seu@email.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="send"
            accessibilityLabel="Seu e-mail"
            onSubmitEditing={() => requestCode()}
            error={error}
          />
        </Field>
      </Screen>
    );
  }

  if (step === "code") {
    return (
      <Screen
        edges={["left", "right", "bottom"]}
        footer={
          <>
            {code.length !== CODE_LENGTH && !busy ? (
              <MissingHint text="Digite os 6 números do código" />
            ) : null}
            <Button
              title="Entrar"
              loading={busy}
              disabled={code.length !== CODE_LENGTH}
              onPress={() => checkCode()}
            />
          </>
        }
      >
        {header}
        <ScreenTitle
          title="Digite o código"
          subtitle={
            <AppText color="textSecondary">
              Enviamos um código de 6 números para{" "}
              <AppText variant="bodyStrong">{email}</AppText>. Ele vale por 10
              minutos.
            </AppText>
          }
        />
        <Field label="Código do e-mail">
          <TextField
            value={code}
            onChangeText={(v) => {
              const digits = v.replace(/\D/g, "").slice(0, CODE_LENGTH);
              setCode(digits);
              setError(null);
              if (digits.length === CODE_LENGTH) checkCode(digits);
            }}
            placeholder="000000"
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete={
              Platform.OS === "android" ? "sms-otp" : "one-time-code"
            }
            maxLength={CODE_LENGTH}
            autoFocus
            accessibilityLabel="Código de 6 números enviado por e-mail"
            style={styles.codeInput}
            error={error}
          />
        </Field>
        {resent && resendIn > 0 ? (
          <AppText
            variant="small"
            color="textSecondary"
            style={{ marginTop: Spacing.two }}
            accessibilityLiveRegion="polite"
          >
            Enviamos um código novo. Use o do último e-mail.
          </AppText>
        ) : null}
        <View style={styles.links}>
          {resendIn > 0 ? (
            <AppText
              variant="small"
              color="textSecondary"
              style={styles.waitText}
            >
              Pedir outro código em {resendIn} s
            </AppText>
          ) : (
            <LinkButton
              title="Enviar outro código"
              onPress={() => requestCode(true)}
            />
          )}
          <LinkButton
            title="Usar outro e-mail"
            onPress={() => {
              setStep("email");
              setCode("");
              setError(null);
            }}
          />
        </View>
      </Screen>
    );
  }

  if (!plan) return header;
  const blocked = asksConsent(plan) && !consent;
  return (
    <Screen
      edges={["left", "right", "bottom"]}
      footer={
        <>
          {blocked ? (
            <MissingHint text="Marque a autorização para continuar" />
          ) : null}
          <Button
            title={
              plan.kind === "download"
                ? "Baixar e continuar"
                : plan.kind === "upload"
                  ? "Enviar e continuar"
                  : "Apagar e baixar da conta"
            }
            variant={plan.kind === "replace" ? "danger" : "primary"}
            loading={busy}
            disabled={blocked}
            onPress={confirm}
          />
          {error ? (
            <AppText
              variant="small"
              color="danger"
              style={styles.center}
              accessibilityLiveRegion="polite"
            >
              {error}
            </AppText>
          ) : null}
          <Button
            title="Cancelar e não entrar"
            variant="ghost"
            disabled={busy}
            onPress={cancel}
          />
        </>
      }
    >
      {header}
      <PlanBody
        plan={plan}
        email={email}
        consent={consent}
        onToggleConsent={() => setConsent((c) => !c)}
      />
    </Screen>
  );
}

function PlanBody({
  plan,
  email,
  consent,
  onToggleConsent,
}: {
  plan: LoginPlan;
  email: string;
  consent: boolean;
  onToggleConsent: () => void;
}) {
  const signedAs = (
    <View style={styles.signedAs}>
      <Icon name="mail" size={15} color="textSecondary" />
      <AppText variant="small" color="textSecondary" style={{ flex: 1 }}>
        Entrando como {email}
      </AppText>
    </View>
  );
  if (plan.kind === "download") {
    return (
      <>
        <ScreenTitle
          eyebrow={signedAs}
          title="Trazer os dados da conta"
          subtitle={
            plan.accountPatients > 0
              ? `A conta tem ${people(plan.accountPatients)} com remédios. Tudo vai aparecer neste celular.`
              : "A conta ainda não tem ninguém cadastrado. Depois de entrar, o que você cadastrar aqui fica guardado nela."
          }
        />
        <Notice
          icon="download"
          tone="brand"
          title="Nada deste celular é apagado"
          text="Este celular ainda não tem dados."
        />
        {asksConsent(plan) ? (
          <ConsentBox consent={consent} onToggle={onToggleConsent} />
        ) : null}
      </>
    );
  }

  if (plan.kind === "upload") {
    const local = `${people(plan.localProfiles)} e ${medications(plan.localMedications)}`;
    return (
      <>
        <ScreenTitle
          eyebrow={signedAs}
          title="Guardar os dados na conta"
          subtitle={`Os dados deste celular (${local}) vão para a conta.${
            plan.accountPatients > 0
              ? ` E o que já está na conta (${people(plan.accountPatients)}) aparece aqui.`
              : ""
          }`}
        />
        <Notice
          icon="upload"
          tone="brand"
          title="Nada é apagado"
          text="O app continua igual. Os dados passam a ficar também na conta."
        />
        {plan.needsConsent ? (
          <ConsentBox consent={consent} onToggle={onToggleConsent} />
        ) : null}
      </>
    );
  }

  const local = `${people(plan.localProfiles)} e ${medications(plan.localMedications)}`;
  const fromAccount =
    plan.accountPatients > 0
      ? `os dados da conta ${email} (${people(plan.accountPatients)})`
      : `os dados da conta ${email}`;
  return (
    <>
      <ScreenTitle eyebrow={signedAs} title="Trocar os dados deste celular" />
      <Notice
        icon="warning"
        tone="danger"
        title="Os dados deste celular serão apagados"
        text={`Tudo o que foi cadastrado aqui (${local}) sai deste celular. No lugar, entram ${fromAccount}. Nada se junta.`}
      />
      <AppText style={{ marginTop: Spacing.three }}>
        {plan.previousEmail
          ? `Os dados apagados continuam guardados na conta ${plan.previousEmail}. Para vê-los de novo, entre com ela.`
          : "Esses dados nunca foram enviados para uma conta. Depois de apagados, não dá para recuperar."}
      </AppText>
      <AppText
        variant="small"
        color="textSecondary"
        style={{ marginTop: Spacing.two }}
      >
        Não quer apagar? Toque em Cancelar: nada muda neste celular.
      </AppText>
    </>
  );
}

const styles = StyleSheet.create({
  headerButton: { minHeight: 44, minWidth: 44, justifyContent: "center" },
  benefits: { gap: Spacing.three, marginTop: Spacing.four },
  benefit: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  codeInput: {
    fontSize: 28,
    letterSpacing: 10,
    fontVariant: ["tabular-nums"],
    textAlign: "center",
    minHeight: 60,
  },
  links: { marginTop: Spacing.two, gap: Spacing.one, alignItems: "flex-start" },
  waitText: { paddingVertical: Spacing.two },
  center: { textAlign: "center" },
  signedAs: { flexDirection: "row", alignItems: "center", gap: 6 },
});

/** Conta vazia num celular vazio: o que for cadastrado depois vai para a conta, então o aceite vem agora. */
function asksConsent(plan: LoginPlan): boolean {
  return (
    (plan.kind === "upload" && plan.needsConsent) ||
    (plan.kind === "download" && plan.accountPatients === 0)
  );
}

function ConsentBox({
  consent,
  onToggle,
}: {
  consent: boolean;
  onToggle: () => void;
}) {
  return (
    <View style={{ marginTop: Spacing.three }}>
      <Checkbox checked={consent} onToggle={onToggle}>
        <AppText variant="small">{SERVER_CONSENT}</AppText>
      </Checkbox>
    </View>
  );
}

/** Frase curta junto ao botão desativado dizendo o que falta (docs/DESIGN.md, item 3). */
function MissingHint({ text }: { text: string }) {
  return (
    <AppText
      variant="small"
      color="textSecondary"
      style={styles.center}
      accessibilityLiveRegion="polite"
    >
      {text}
    </AppText>
  );
}
