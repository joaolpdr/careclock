import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import type { CareAlert } from '@/data/alerts';
import { formatAmount, formatDateBR, formatDayMonth, formatDuration, formatTime, PRESCRIPTION_LABEL, unitLabel } from '@/lib/format';

import { Icon, type IconName } from './icon';
import { AppText, Card } from './primitives';
import { profileLabel } from './profile-filter';

type Tone = 'danger' | 'warn' | 'textSecondary';

interface AlertCopy {
  icon: IconName;
  tone: Tone;
  status: string;
  detail: string;
  action: string;
  open: () => void;
}

const inDays = (days: number) => (days <= 0 ? 'hoje' : days === 1 ? 'amanhã' : `em ${days} dias`);

/** O que o cartão diz e para onde leva. */
function describe(alert: CareAlert): AlertCopy {
  const { med } = alert.view;
  const id = String(med.id);
  switch (alert.kind) {
    case 'prescription':
      return {
        icon: 'prescription',
        tone: alert.expired ? 'danger' : 'warn',
        status: alert.expired ? 'Receita vencida' : `Receita vence ${inDays(alert.daysLeft)}`,
        detail: alert.expired
          ? `${PRESCRIPTION_LABEL[med.prescriptionType]} · venceu em ${formatDateBR(alert.expiresOn)}. Sem ela não dá para comprar.`
          : `${PRESCRIPTION_LABEL[med.prescriptionType]} · dia ${formatDayMonth(alert.expiresOn)}`,
        action: 'Registrar nova receita',
        open: () => router.push({ pathname: '/remedio/[id]/nova-receita', params: { id } }),
      };
    case 'stock': {
      const left = `${formatAmount(med.stockQuantity)} ${unitLabel(med.unit, med.stockQuantity)}`;
      return {
        icon: 'stock',
        tone: alert.empty ? 'danger' : 'warn',
        status: alert.empty ? 'Estoque acabou' : `Estoque acaba ${inDays(alert.daysLeft)}`,
        detail: alert.empty ? 'Não há o suficiente para a próxima dose' : `Em casa: ${left}`,
        action: 'Comprei mais',
        open: () => router.push({ pathname: '/remedio/[id]/comprar', params: { id } }),
      };
    }
    case 'dose':
      return {
        icon: 'alarm',
        // Vermelho só para a dose atrasada de hoje; a esquecida ontem já não se resolve "agora" (docs/DESIGN.md §4).
        tone: alert.status === 'late' ? 'danger' : 'warn',
        status: alert.status === 'late' ? `Dose atrasada há ${formatDuration(alert.minutesPastDue)}` : 'Dose esquecida ontem',
        detail: `Das ${formatTime(alert.scheduledAt)} · sem registro`,
        action: 'Registrar o que aconteceu',
        open: () => router.push({ pathname: '/dose', params: { med: id, at: String(alert.scheduledAt.getTime()) } }),
      };
    case 'incomplete':
      return {
        icon: 'edit',
        tone: 'warn',
        status:
          alert.missingPrescription && alert.missingStock
            ? 'Faltam a receita e o estoque'
            : alert.missingPrescription
              ? 'Falta a receita'
              : 'Falta o estoque',
        detail: alert.missingPrescription ? 'Sem isso, não dá para avisar antes de vencer' : 'Sem isso, não dá para avisar antes de acabar',
        action: 'Completar agora',
        open: () => router.push({ pathname: '/remedio/[id]/editar', params: { id } }),
      };
    case 'treatment':
      return {
        icon: 'calendar',
        tone: 'textSecondary',
        status: `Tratamento termina ${inDays(alert.daysLeft)}`,
        detail: `Último dia: ${formatDayMonth(alert.lastDay)}`,
        action: 'Ver o remédio',
        open: () => router.push({ pathname: '/remedio/[id]', params: { id } }),
      };
  }
}

/** Cartão da central de alertas (T13). O cartão inteiro é o botão. */
export function AlertCard({ alert }: { alert: CareAlert }) {
  const copy = describe(alert);
  const { med, profile } = alert.view;
  const name = [med.name, med.strength].filter(Boolean).join(' ');
  const who = profileLabel(profile);
  return (
    <Card onPress={copy.open} accessibilityLabel={[copy.status, name, who, copy.detail, copy.action].filter(Boolean).join(', ')}>
      <View style={styles.status}>
        <Icon name={copy.icon} size={16} color={copy.tone} />
        <AppText variant="smallStrong" color={copy.tone} style={{ flex: 1 }}>
          {copy.status}
        </AppText>
      </View>
      <AppText variant="subheading">{name}</AppText>
      <AppText variant="small" color="textSecondary">
        {[who, copy.detail].filter(Boolean).join(' · ')}
      </AppText>
      <View style={styles.action}>
        <AppText variant="bodyStrong" color="brand">
          {copy.action}
        </AppText>
        <Icon name="chevron" size={13} color="brand" />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: Spacing.one },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12 },
});
