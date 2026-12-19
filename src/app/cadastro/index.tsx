import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { catalog, useCatalogVersion, type CatalogEntry } from '@/catalog';
import { Radius, Spacing } from '@/constants/theme';
import { applyCatalogEntry, useMedicationDraft } from '@/data/medication-draft';
import { useTheme } from '@/hooks/use-theme';
import { RegistrationHeader } from '@/ui/registration-header';
import { Icon } from '@/ui/icon';
import { PickedCard } from '@/ui/picked-card';
import { AppText, Button, Field, Screen } from '@/ui/primitives';
import { WhoPicker } from '@/ui/who-picker';

/** T9 — Passo 1: qual remédio (US-05). */
export default function PickMedicationScreen() {
  const theme = useTheme();
  const { draft, update, replace } = useMedicationDraft();
  const [query, setQuery] = useState(draft.catalogId ? draft.name : '');
  // Muda quando a lista termina de ser importada: a busca refaz com os dados novos.
  const catalogVersion = useCatalogVersion();
  const groups = useMemo(() => (catalogVersion ? catalog.search(query) : []), [query, catalogVersion]);
  const picked = draft.catalogId && catalogVersion ? catalog.byId(draft.catalogId) : undefined;

  const pick = (entry: CatalogEntry) => {
    if (entry.kind === 'name_only') {
      // Só o nome (fitoterápico, homeopático…): a lista não traz concentração nem forma, a pessoa completa à mão.
      replace({ ...draft, catalogId: null, name: entry.brand, strength: '', activeIngredient: entry.activeIngredient || null, packageSize: null });
      router.push('/cadastro/manual');
      return;
    }
    replace(applyCatalogEntry(draft, entry));
  };

  return (
    <Screen
      edges={['left', 'right', 'bottom']}
      footer={
        <>
          {picked && draft.profileId ? null : (
            <AppText variant="small" color="textSecondary" style={{ textAlign: 'center' }}>
              {draft.profileId ? 'Escolha um remédio da lista para continuar.' : 'Escolha para quem é o remédio.'}
            </AppText>
          )}
          <Button title="Continuar" disabled={!picked || !draft.profileId} onPress={() => router.push('/cadastro/dose')} />
        </>
      }>
      <RegistrationHeader step={1} title="Qual remédio?" />
      <WhoPicker value={draft.profileId} onChange={(profileId) => update({ profileId })} />

      <Field label="Nome do remédio" hint="Busque pelo nome da caixa ou pelo princípio ativo, ou escaneie a caixa.">
        <View style={[styles.search, { borderColor: theme.brand, backgroundColor: theme.surface }]}>
          <Icon name="search" size={18} color="textSecondary" />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Ex.: Rivotril, losartana"
            placeholderTextColor={theme.textSecondary}
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel="Buscar pelo nome da caixa ou princípio ativo"
            style={[styles.searchInput, { color: theme.text }]}
          />
          <Pressable
            onPress={() => router.push('/cadastro/escanear')}
            accessibilityRole="button"
            accessibilityLabel="Escanear a caixa com a câmera"
            style={[styles.scanButton, { backgroundColor: theme.brand }]}>
            <Icon name="scan" size={22} color="onBrand" />
          </Pressable>
        </View>
      </Field>

      {query.trim().length >= 2 && groups.length === 0 ? (
        <AppText color="textSecondary" style={{ marginTop: 12 }}>
          {catalogVersion ? `Nada encontrado para “${query.trim()}”.` : 'A lista de medicamentos ainda está sendo preparada. Tente de novo em instantes.'}
        </AppText>
      ) : null}

      {groups.length ? (
        <View style={[styles.results, { backgroundColor: theme.backgroundElement }]} accessibilityRole="list">
          {groups.map((group) => (
            <View key={group.title}>
              <AppText variant="eyebrow" color="textSecondary" style={styles.groupTitle}>
                {group.title}
              </AppText>
              {group.entries.map((entry) => {
                const on = entry.id === draft.catalogId;
                return (
                  <Pressable
                    key={entry.id}
                    onPress={() => pick(entry)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    style={[styles.result, on && { backgroundColor: theme.brandSoft }]}>
                    <View style={[styles.radio, { borderColor: on ? theme.brand : theme.textSecondary, borderWidth: on ? 7 : 2 }]} />
                    <View style={{ flex: 1 }}>
                      <AppText variant="bodyStrong">{[entry.brand, entry.strength].filter(Boolean).join(' ')}</AppText>
                      <AppText variant="small" color="textSecondary">
                        {entry.kind === 'name_only'
                          ? 'Só o nome · você completa a forma e a dose'
                          : [entry.generic ? 'Genérico' : '', entry.form, entry.packageLabel, entry.manufacturer].filter(Boolean).join(' · ')}
                      </AppText>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      ) : null}

      {picked ? <PickedCard entry={picked} /> : null}

      <Button title="Não encontrou? Digitar o nome" variant="ghost" style={{ marginTop: Spacing.two }} onPress={() => router.push('/cadastro/manual')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, borderRadius: Radius.sm, borderWidth: 1.5, paddingLeft: 14, paddingRight: 6 },
  searchInput: { flex: 1, fontSize: 17, minHeight: 48 },
  scanButton: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  results: { marginTop: 10, borderRadius: Radius.md, paddingHorizontal: 12, paddingBottom: Spacing.two },
  groupTitle: { paddingTop: 12, paddingBottom: Spacing.one },
  result: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 10, paddingVertical: Spacing.two, borderRadius: 12 },
  radio: { width: 22, height: 22, borderRadius: 11 },
});
