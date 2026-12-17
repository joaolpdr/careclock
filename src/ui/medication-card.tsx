import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import type { MedicationView } from '@/data/medication-view';
import { toLocalDate } from '@/domain/dates';
import { toMedicationPlan } from '@/db/mappers';
import { useTheme } from '@/hooks/use-theme';
import { formatDayMonth, formatDose, formatSchedule, PRESCRIPTION_LABEL, unitLabel } from '@/lib/format';

import { profileLabel } from './profile-filter';
import { AppText, Badge, Badges, Card } from './primitives';

/** Selos de tratamento, receita e pendências (US-08, US-09, US-11, US-22). Neutros; cor só no que pede ação. */
export function MedicationBadges({ view }: { view: MedicationView }) {
  const { med, renewal } = view;
  return (
    <Badges>
      {med.treatmentType === 'CONTINUOUS' ? (
        <Badge label="Uso contínuo" />
      ) : (
        <Badge label={`Temporário${med.durationDays ? ` · ${med.durationDays} dias` : ''}`} />
      )}
      {med.prescriptionType === 'CONTROLE_ESPECIAL' ? <Badge label="Controle especial" /> : null}
      {med.prescriptionType === 'ANTIMICROBIANO' ? <Badge label="Antimicrobiano" /> : null}
      {view.missingPrescription ? <Badge label="Falta a receita" icon="prescription" tone="warn" /> : null}
      {renewal?.status === 'EXPIRED' ? <Badge label="Receita vencida" tone="danger" /> : null}
      {renewal?.status === 'RENEW_SOON' ? (
        <Badge label={`Receita vence ${formatDayMonth(renewal.expiresOn)}`} tone="danger" />
      ) : null}
      {renewal?.status === 'VALID' && med.prescriptionType === 'SIMPLES' ? (
        <Badge label={`${PRESCRIPTION_LABEL.SIMPLES} · vence ${formatDayMonth(renewal.expiresOn)}`} />
      ) : null}
      {view.missingStock ? <Badge label="Falta o estoque" icon="stock" tone="warn" /> : null}
    </Badges>
  );
}

export function stockSummary(view: MedicationView): { text: string; ratio: number; tone: 'ok' | 'low' | 'critical' } | null {
  const { med, forecast } = view;
  if (!forecast) return null;
  const qty = `${Math.round(med.stockQuantity * 100) / 100} ${unitLabel(med.unit, med.stockQuantity)}`;
  const capacity = med.unitsPerPackage ?? Math.max(med.stockQuantity, 1);
  const ratio = Math.max(0, Math.min(1, med.stockQuantity / capacity));
  switch (forecast.status) {
    case 'SUFFICIENT_UNTIL_END':
      return { text: `${qty} · suficiente até o fim`, ratio: 1, tone: 'ok' };
    case 'EMPTY':
      return { text: 'Sem estoque', ratio: 0, tone: 'critical' };
    case 'LOW':
      return { text: `${qty} · acaba em ${forecast.daysRemaining} dia${forecast.daysRemaining === 1 ? '' : 's'}`, ratio, tone: 'low' };
    default:
      return {
        text: `${qty} · até ${forecast.runsOutAt ? formatDayMonth(toLocalDate(forecast.runsOutAt)) : '—'}`,
        ratio,
        tone: 'ok',
      };
  }
}

export function StockBar({ ratio, tone }: { ratio: number; tone: 'ok' | 'low' | 'critical' }) {
  const theme = useTheme();
  const color = tone === 'ok' ? theme.brand : tone === 'low' ? theme.warn : theme.danger;
  return (
    <View style={[styles.bar, { backgroundColor: theme.backgroundSelected }]}>
      <View style={{ width: `${Math.round(ratio * 100)}%`, height: '100%', borderRadius: 4, backgroundColor: color }} />
    </View>
  );
}

/** Cartão da lista de remédios (T2). */
export function MedicationCard({ view, showPerson }: { view: MedicationView; showPerson: boolean }) {
  const { med } = view;
  const stock = stockSummary(view);
  const schedule = formatSchedule(toMedicationPlan(med).schedule);
  const title = [med.name, med.strength].filter(Boolean).join(' ');
  return (
    <Card onPress={() => router.push(`/remedio/${med.id}`)} accessibilityLabel={`${title}, ${profileLabel(view.profile)}`}>
      {showPerson ? (
        <AppText variant="smallStrong" style={{ color: view.profile?.color ?? undefined }}>
          ● {profileLabel(view.profile)}
        </AppText>
      ) : null}
      <AppText variant="subheading" style={{ fontSize: 18 }}>
        {title}
      </AppText>
      <AppText variant="small" color="textSecondary">
        {formatDose(med.doseAmount, med.unit)} · {schedule}
      </AppText>
      <MedicationBadges view={view} />
      {stock ? (
        <View style={{ marginTop: 12, gap: 6 }}>
          <View style={styles.stockRow}>
            <AppText variant="small" color="textSecondary">
              Estoque
            </AppText>
            <AppText variant="smallStrong" color={stock.tone === 'ok' ? 'text' : stock.tone === 'low' ? 'warn' : 'danger'}>
              {stock.text}
            </AppText>
          </View>
          <StockBar ratio={stock.ratio} tone={stock.tone} />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  stockRow: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.two },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden' },
});
