import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";

import { AccountRunner } from "@/account";
import { CatalogRunner } from "@/catalog";
import { Colors } from "@/constants/theme";
import { isOnboardingDone, useOnboardingState } from "@/data/hooks";
import { DatabaseGate } from "@/db/database-gate";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { ReminderSync } from "@/notifications/reminder-sync";
import { HeaderCancel } from "@/ui/header-cancel";

SplashScreen.preventAutoHideAsync();

export const unstable_settings = { anchor: "(tabs)" };

/** Formulário em janela: o "Cancelar" fica na barra de cima, que sem ele seria um vazio. */
const MODAL_FORM = {
  title: "",
  presentation: "modal",
  headerLeft: () => <HeaderCancel />,
} as const;

function RootStack() {
  const live = useOnboardingState();
  const { ready } = live;
  // Lido do banco já no 1º render (o DatabaseGate só chega aqui com ele pronto). Começar em "falso" e virar "verdadeiro"
  // trocava os guards com a pilha montada, e o app abria na conta, a única tela fora deles.
  const [doneAtStart] = useState(isOnboardingDone);
  const done = ready ? live.done : doneAtStart;

  // A pilha monta desde o primeiro render: montada depois, o Expo Router perde a rota inicial e a tela fica branca.
  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);

  return (
    <>
      <AccountRunner />
      <CatalogRunner />
      {done ? <ReminderSync /> : null}
      <Stack
        screenOptions={{
          headerBackButtonDisplayMode: "minimal",
          headerShadowVisible: false,
        }}
      >
        <Stack.Protected guard={!done}>
          <Stack.Screen name="boas-vindas" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={done}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="cadastro"
            options={{ headerShown: false, presentation: "fullScreenModal" }}
          />
          <Stack.Screen name="remedio/[id]/index" options={{ title: "" }} />
          <Stack.Screen
            name="remedio/[id]/editar"
            options={MODAL_FORM}
          />
          <Stack.Screen
            name="remedio/encerrados"
            options={{ title: "" }}
          />
          <Stack.Screen
            name="dependente/novo"
            options={MODAL_FORM}
          />
          <Stack.Screen
            name="dependente/adicionado"
            options={{ headerShown: false, presentation: "modal" }}
          />
          <Stack.Screen name="dependente/[id]" options={{ title: "" }} />
          <Stack.Screen name="ajustes" options={{ title: "" }} />
          <Stack.Screen
            name="dose"
            options={{
              headerShown: false,
              presentation: "formSheet",
              sheetAllowedDetents: "fitToContents",
              sheetGrabberVisible: true,
              sheetCornerRadius: 28,
            }}
          />
          <Stack.Screen
            name="sair"
            options={{
              headerShown: false,
              presentation: "formSheet",
              sheetAllowedDetents: "fitToContents",
              sheetGrabberVisible: true,
              sheetCornerRadius: 28,
            }}
          />
          <Stack.Screen
            name="remedio/[id]/historico"
            options={{ title: "" }}
          />
          <Stack.Screen name="alertas" options={{ title: "" }} />
          <Stack.Screen
            name="remedio/[id]/comprar"
            options={MODAL_FORM}
          />
          <Stack.Screen
            name="remedio/[id]/nova-receita"
            options={MODAL_FORM}
          />
          <Stack.Screen name="viagem/[id]" options={{ title: "" }} />
          <Stack.Screen
            name="viagem/nova"
            options={MODAL_FORM}
          />
        </Stack.Protected>
        {/* Fora dos guards: a conta abre nas boas-vindas ("Já tenho conta") e em Ajustes. Por último: a primeira tela
            liberada é a de partida, e ela precisa ser (tabs) ou boas-vindas. */}
        <Stack.Screen
          name="conta"
          options={{ title: "", presentation: "modal" }}
        />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const scheme = useColorScheme();
  const dark = scheme === "dark";
  const base = dark ? DarkTheme : DefaultTheme;
  const colors = Colors[dark ? "dark" : "light"];
  return (
    <ThemeProvider
      value={{
        ...base,
        colors: {
          ...base.colors,
          primary: colors.brand,
          background: colors.background,
          card: colors.background,
          text: colors.text,
        },
      }}
    >
      <DatabaseGate>
        <RootStack />
      </DatabaseGate>
    </ThemeProvider>
  );
}
