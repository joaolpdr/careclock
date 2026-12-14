import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { MinTouch, Spacing, type ThemeColor } from '@/constants/theme';
import { itemQuantity, medicationTitle, prescriptionText, stockText, type TripItem, type TripPhase } from '@/data/trip-view';
import type { TripRow } from '@/db/schema';
import { useTheme } from '@/hooks/use-theme';
import { selectionTick } from '@/lib/haptics';

import { Icon, type IconName } from './icon';
import { AppText, Button, Card } from './primitives';

/**
 * Um remédio da mala (T6): a linha de cima marca como separado; embaixo, só o que pede ação
 * (comprar, renovar a receita, informar o estoque).
 */
export function TripItemCard({
  item,
  trip,
  phase,
  showPerson,
  onToggle,
}: {
  item: TripItem;
  trip: TripRow;
  phase: TripPhase;
  showPerson: boolean;
  onToggle: () => void;
}) {
  const theme = useTheme();
  const { med, profile, stock, prescriptionIssue, missingPrescription, packed } = item;
  const title = medicationTitle(med);
  const person = profile.isOwner ? 'Você' : profile.name;
  const quantity = itemQuantity(item);
  const short = stock.kind === 'KNOWN' && stock.shortfall > 0;

  const buy = () => router.push(`/remedio/${med.id}/comprar`);
  const renew = () => router.push(`/remedio/${med.id}/nova-receita`);

  return (
    <Card>
      <Pressable
        onPress={() => {
          selectionTick();
          onToggle();
        }}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: packed }}
        accessibilityLabel={[title, showPerson ? person : null, quantity].filter(Boolean).join(', ')}
        accessibilityHint={packed ? 'Toque para tirar da mala' : 'Toque para marcar como separado'}
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
        <View
          style={[
            styles.box,
            { borderColor: packed ? theme.brand : theme.textSecondary, backgroundColor: packed ? theme.brand : 'transparent' },
          ]}>
          {packed ? <Icon name="check" size={16} color="onBrand" /> : null}
        </View>
        <View style={{ flex: 1 }}>
          <AppText variant="subheading">{title}</AppText>
          {showPerson ? (
            <AppText variant="small" color="textSecondary">
              {person}
            </AppText>
          ) : null}
          <AppText variant="bodyStrong" style={{ marginTop: 2 }}>
            {quantity}
          </AppText>
        </View>
      </Pressable>

      <View style={styles.status}>
        <StatusLine
          icon={short ? 'warning' : stock.kind === 'UNKNOWN' ? 'stock' : 'check'}
          color={short ? 'danger' : stock.kind === 'UNKNOWN' ? 'warn' : 'textSecondary'}
          text={stockText(stock, phase)}
        />
        {short || stock.kind === 'UNKNOWN' ? (
          <Button
            title={short ? 'Comprei mais' : 'Informar estoque'}
            accessibilityLabel={short ? `Comprei mais ${title}` : `Informar o estoque de ${title}`}
            variant="secondary"
            compact
            icon={<Icon name="cart" size={17} />}
            onPress={buy}
          />
        ) : null}

        {prescriptionIssue || missingPrescription ? (
          <>
            <StatusLine
              icon="prescription"
              color={prescriptionIssue ? 'warn' : 'textSecondary'}
              text={prescriptionIssue ? prescriptionText(prescriptionIssue, trip) : 'Receita não cadastrada: não dá para saber se vence'}
            />
            <Button
              title="Nova receita"
              accessibilityLabel={`Nova receita de ${title}`}
              variant="secondary"
              compact
              icon={<Icon name="prescription" size={17} />}
              onPress={renew}
            />
          </>
        ) : null}
      </View>
    </Card>
  );
}

function StatusLine({ icon, color, text }: { icon: IconName; color: ThemeColor; text: string }) {
  return (
    <View style={styles.statusLine}>
      <Icon name={icon} size={16} color={color} />
      <AppText variant={color === 'textSecondary' ? 'small' : 'smallStrong'} color={color} style={{ flex: 1 }}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 14, minHeight: MinTouch },
  box: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  status: { gap: Spacing.two, marginTop: 12 },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
});
