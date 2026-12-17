import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { parseQuantity } from '@/data/save-medication';
import { packageWords, previewPurchase } from '@/data/stock-actions';
import { repositories } from '@/db/client';
import type { MedicationRow } from '@/db/schema';
import { formatAmount, unitLabel } from '@/lib/format';
import { successBuzz } from '@/lib/haptics';
import { AppText, Button, Card, Chip, ChipGroup, EmptyState, Field, Highlight, Screen, ScreenTitle, Segmented, Stepper, TextField } from '@/ui/primitives';

const PACKAGE_SHORTCUTS = [1, 2, 3];
const MAX_PACKAGES = 99;

/** T15 — Comprei mais: soma a compra ao estoque (US-26). */
export default function BuyStockScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Leitura única: o formulário não deve mudar de base enquanto a pessoa preenche.
  const [med] = useState(() => repositories.medications.get(Number(id)));
  if (!med) {
    return (
      <Screen edges={['left', 'right', 'bottom']}>
        <EmptyState icon="pill" title="Remédio não encontrado" text="Ele pode ter sido excluído." />
      </Screen>
    );
  }
  return <BuyStockForm med={med} />;
}

function BuyStockForm({ med }: { med: MedicationRow }) {
  const [now] = useState(() => new Date());
  const [mode, setMode] = useState<'package' | 'loose'>(med.unitsPerPackage ? 'package' : 'loose');
  const [packages, setPackages] = useState(1);
  const [loose, setLoose] = useState('');
  const [error, setError] = useState<string | null>(null);
  const saved = useRef(false);

  const words = packageWords(med.unit);
  const countLabel = (n: number) => `${n} ${n === 1 ? words.singular : words.plural}`;
  const quantity = mode === 'package' ? packages * (med.unitsPerPackage ?? 0) : (parseQuantity(loose) ?? 0);
  const preview = quantity > 0 ? previewPurchase(med, quantity, now) : null;
  const plural = unitLabel(med.unit, 2);

  const save = () => {
    if (saved.current) return; // toque duplo somaria a compra duas vezes
    if (!(quantity > 0)) {
      setError('Informe uma quantidade maior que zero');
      return;
    }
    try {
      repositories.medications.addStock(med.id, quantity);
    } catch (e) {
      Alert.alert('Não foi possível salvar', e instanceof Error ? e.message : String(e));
      return;
    }
    saved.current = true;
    successBuzz();
    if (router.canGoBack()) router.back();
    else router.replace(`/remedio/${med.id}`);
  };

  return (
    <Screen edges={['left', 'right', 'bottom']} footer={<Button title="Salvar" onPress={save} />}>
      <ScreenTitle
        eyebrow={[med.name, med.strength].filter(Boolean).join(' ')}
        title="Comprei mais"
        subtitle={
          med.stockKnown
            ? `Você tem ${formatAmount(med.stockQuantity)} ${unitLabel(med.unit, med.stockQuantity)} em casa.`
            : 'O estoque ainda não foi informado.'
        }
      />
      <View style={{ height: Spacing.two }} />

      {med.unitsPerPackage ? (
        <Segmented
          accessibilityLabel="Como você quer contar"
          value={mode}
          onChange={(value) => {
            setMode(value);
            setError(null);
          }}
          options={[
            { value: 'package', label: `${words.plural[0].toUpperCase()}${words.plural.slice(1)} de ${formatAmount(med.unitsPerPackage)}` },
            { value: 'loose', label: 'Quantidade avulsa' },
          ]}
        />
      ) : null}

      {mode === 'package' ? (
        <Field label={words.question}>
          <Stepper
            label={countLabel(packages)}
            accessibilityLabel={words.question}
            onDecrement={() => setPackages((n) => Math.max(1, n - 1))}
            onIncrement={() => setPackages((n) => Math.min(MAX_PACKAGES, n + 1))}
          />
          <View style={{ marginTop: Spacing.two }}>
            <ChipGroup>
              {PACKAGE_SHORTCUTS.map((n) => (
                <Chip key={n} label={countLabel(n)} selected={packages === n} onPress={() => setPackages(n)} />
              ))}
            </ChipGroup>
          </View>
        </Field>
      ) : (
        <Field label={`Quantidade comprada (${plural})`}>
          <TextField
            value={loose}
            onChangeText={(value) => {
              setLoose(value);
              setError(null);
            }}
            keyboardType="decimal-pad"
            placeholder="Ex.: 10"
            accessibilityLabel={`Quantidade comprada, em ${plural}`}
            error={error}
          />
        </Field>
      )}

      {preview ? (
        <Card style={{ marginTop: Spacing.four, gap: Spacing.one }}>
          <AppText variant="smallStrong" color="textSecondary">
            Novo estoque
          </AppText>
          <View accessible accessibilityLabel={`Novo estoque: ${preview.sum}`} accessibilityLiveRegion="polite" style={{ gap: 2 }}>
            <AppText variant="small" color="textSecondary">
              {formatAmount(preview.total - quantity)} + {formatAmount(quantity)} =
            </AppText>
            <Highlight>
              <AppText variant="heading">
                {formatAmount(preview.total)} {unitLabel(med.unit, preview.total)}
              </AppText>
            </Highlight>
          </View>
          <AppText color="textSecondary">{preview.lasts}</AppText>
        </Card>
      ) : null}
      {med.stockKnown ? null : (
        <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.two }}>
          O estoque nunca foi informado, então a conta começa do zero.{' '}
          {mode === 'package' ? 'Se ainda sobrou algum em casa, use “Quantidade avulsa” e informe o total.' : 'Se ainda sobrou algum em casa, inclua na quantidade.'}
        </AppText>
      )}
    </Screen>
  );
}
