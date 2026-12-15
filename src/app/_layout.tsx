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
  const { done } = useOnboardingState();

  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);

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
          options={{ title: "Sua conta", presentation: "modal" }}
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
            options={{ title: "Editar remédio", presentation: "modal" }}
          />
          <Stack.Screen
            name="remedio/encerrados"
            options={{ title: "Encerrados" }}
          />
          <Stack.Screen
            name="dependente/novo"
            options={{ title: "Novo dependente", presentation: "modal" }}
          />
          <Stack.Screen
            name="dependente/adicionado"
            options={{ headerShown: false, presentation: "modal" }}
          />
          <Stack.Screen name="dependente/[id]" options={{ title: "Editar" }} />
          <Stack.Screen name="ajustes" options={{ title: "Ajustes" }} />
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
            options={{ title: "Histórico" }}
          />
          <Stack.Screen name="alertas" options={{ title: "Atenção" }} />
          <Stack.Screen
            name="remedio/[id]/comprar"
            options={{ title: "Comprei mais", presentation: "modal" }}
          />
          <Stack.Screen
            name="remedio/[id]/nova-receita"
            options={{ title: "Nova receita", presentation: "modal" }}
          />
          <Stack.Screen name="viagem/[id]" options={{ title: "" }} />
          <Stack.Screen
            name="viagem/nova"
            options={{ title: "Nova viagem", presentation: "modal" }}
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
