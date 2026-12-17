import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";

import { AccountRunner } from "@/account";
import { Colors } from "@/constants/theme";
import { useOnboardingState } from "@/data/hooks";
import { DatabaseGate } from "@/db/database-gate";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { ReminderSync } from "@/notifications/reminder-sync";

SplashScreen.preventAutoHideAsync();

export const unstable_settings = { anchor: "(tabs)" };

function RootStack() {
  const { done, ready } = useOnboardingState();

  // A abertura só sai quando já se sabe se é a primeira vez: sem isso, as boas-vindas piscam para quem já usa.
  // A pilha monta desde o primeiro render (montada depois, o Expo Router perde a rota inicial e a tela fica branca);
  // é a abertura, ainda à frente, que esconde a troca de guard enquanto os dados chegam.
  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);

  return (
    <>
      <AccountRunner />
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
        {/* Fora dos guards: a conta abre nas boas-vindas ("Já tenho conta") e em Ajustes. */}
        <Stack.Screen
          name="conta"
          options={{ title: "", presentation: "modal" }}
        />
        <Stack.Protected guard={done}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="cadastro"
            options={{ headerShown: false, presentation: "fullScreenModal" }}
          />
          <Stack.Screen name="remedio/[id]/index" options={{ title: "" }} />
          <Stack.Screen
            name="remedio/[id]/editar"
            options={{ title: "", presentation: "modal" }}
          />
          <Stack.Screen
            name="remedio/encerrados"
            options={{ title: "" }}
          />
          <Stack.Screen
            name="dependente/novo"
            options={{ title: "", presentation: "modal" }}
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
            options={{ title: "", presentation: "modal" }}
          />
          <Stack.Screen
            name="remedio/[id]/nova-receita"
            options={{ title: "", presentation: "modal" }}
          />
          <Stack.Screen name="viagem/[id]" options={{ title: "" }} />
          <Stack.Screen
            name="viagem/nova"
            options={{ title: "", presentation: "modal" }}
          />
        </Stack.Protected>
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
