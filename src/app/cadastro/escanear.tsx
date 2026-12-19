import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { catalog, useCatalogVersion, type CatalogEntry } from '@/catalog';
import { Radius, Spacing } from '@/constants/theme';
import { applyCatalogEntry, useMedicationDraft } from '@/data/medication-draft';
import { useTheme } from '@/hooks/use-theme';
import { Icon } from '@/ui/icon';
import { PickedCard } from '@/ui/picked-card';
import { AppText, Button, Loading } from '@/ui/primitives';

type ScanResult = { kind: 'found'; entry: CatalogEntry } | { kind: 'not-found'; code: string };

/** T9b / T21 / T22 — Escanear a caixa (US-06). */
export default function ScanScreen() {
  const theme = useTheme();
  const { draft, replace } = useMedicationDraft();
  const [permission, requestPermission] = useCameraPermissions();
  const [result, setResult] = useState<ScanResult | null>(null);
  const [torch, setTorch] = useState(false);
  const handled = useRef(false);
  const catalogVersion = useCatalogVersion();

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) requestPermission();
  }, [permission, requestPermission]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/cadastro'));

  const onScanned = ({ data }: BarcodeScanningResult) => {
    if (handled.current) return;
    handled.current = true;
    const entry = catalog.byBarcode(data);
    setResult(entry ? { kind: 'found', entry } : { kind: 'not-found', code: data });
  };

  const retry = () => {
    handled.current = false;
    setResult(null);
  };

  if (!permission) return <Loading />;

  if (!permission.granted) {
    return (
      <SafeAreaView style={[styles.dark, styles.center]}>
        <View style={styles.deniedBody}>
          <View style={styles.bigIcon}>
            <Icon name="scan" size={56} tint="#FFFFFF" />
          </View>
          <AppText variant="heading" style={styles.light} accessibilityRole="header">
            A câmera está desligada para o CareClock
          </AppText>
          <AppText style={[styles.light, { opacity: 0.8, marginTop: Spacing.two }]}>
            Usamos a câmera só para ler o código de barras da caixa. Nada é gravado.
          </AppText>
        </View>
        <View style={styles.actions}>
          {permission.canAskAgain ? (
            <Button title="Permitir a câmera" onPress={requestPermission} />
          ) : (
            <Button title="Abrir ajustes do celular" onPress={() => Linking.openSettings()} />
          )}
          <Button title="Buscar pelo nome" variant="ghost" onPress={() => router.replace('/cadastro')} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.dark}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e'] }}
        onBarcodeScanned={result ? undefined : onScanned}
      />
      <SafeAreaView style={{ flex: 1 }} pointerEvents="box-none">
        <View style={styles.top}>
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Fechar" style={styles.round}>
            <Icon name="close" size={18} tint="#FFFFFF" />
          </Pressable>
          <AppText variant="bodyStrong" style={styles.light}>
            Escanear remédio
          </AppText>
          <Pressable
            onPress={() => setTorch((t) => !t)}
            accessibilityRole="switch"
            accessibilityState={{ checked: torch }}
            accessibilityLabel="Lanterna"
            style={styles.round}>
            <Icon name="torch" size={18} tint={torch ? '#FFE27A' : '#FFFFFF'} />
          </Pressable>
        </View>
        <View style={styles.frameArea} pointerEvents="none">
          <View style={[styles.frame, { borderColor: '#3DDC97' }]} />
          <AppText style={[styles.light, { marginTop: Spacing.three, textAlign: 'center' }]}>
            Aponte para o código de barras da caixa
          </AppText>
        </View>
      </SafeAreaView>

      {result ? (
        <View style={[styles.sheet, { backgroundColor: theme.background }]} accessibilityViewIsModal>
          {result.kind === 'found' ? (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="check" size={15} color="brand" />
                <AppText color="textSecondary">Encontramos este remédio</AppText>
              </View>
              <PickedCard entry={result.entry} />
              <Button
                title="Usar este remédio"
                style={{ marginTop: Spacing.three }}
                onPress={() => {
                  replace(applyCatalogEntry(draft, result.entry));
                  router.replace('/cadastro/dose');
                }}
              />
              <Button title="Não é este — buscar pelo nome" variant="ghost" onPress={() => router.replace('/cadastro')} />
            </>
          ) : (
            <>
              <AppText variant="subheading">Não achamos este código no catálogo</AppText>
              <AppText color="textSecondary" style={{ marginTop: Spacing.one }}>
                {catalogVersion
                  ? 'Pode ser manipulado, suplemento ou um remédio que ainda não está na lista. Cadastre digitando o nome.'
                  : 'A lista de medicamentos ainda está sendo preparada. Tente de novo em instantes ou cadastre digitando o nome.'}
              </AppText>
              <Button title="Digitar o nome" style={{ marginTop: Spacing.three }} onPress={() => router.replace('/cadastro/manual')} />
              <Button title="Tentar de novo" variant="ghost" onPress={retry} />
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  dark: { flex: 1, backgroundColor: '#0B0D10' },
  center: { justifyContent: 'space-between' },
  light: { color: '#FFFFFF' },
  deniedBody: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: Spacing.four, gap: Spacing.one },
  bigIcon: { marginBottom: Spacing.three },
  actions: { padding: Spacing.four - 4, gap: Spacing.one },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: Spacing.three },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  frameArea: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  frame: { width: 260, height: 120, borderWidth: 4, borderRadius: Radius.sm },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: Radius.lg, borderTopRightRadius: Radius.lg, padding: Spacing.four - 4, paddingBottom: Spacing.five },
});
