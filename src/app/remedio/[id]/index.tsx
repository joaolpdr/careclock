import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useMedication, usePrescriptions, useProfiles } from '@/data/hooks';
import { buildMedicationView, latestPrescriptionByMedication } from '@/data/medication-view';
import { prescriptionPhotoUri } from '@/data/prescription-photo';
import { scheduleFromRow } from '@/db/mappers';
import { addDaysToLocalDate, toLocalDate } from '@/domain/dates';
import { requiresPrescription } from '@/domain/prescription';
import { useTheme } from '@/hooks/use-theme';
import { formatAmount, formatDateBR, formatDayMonth, formatDose, formatSchedule, PRESCRIPTION_LABEL, unitLabel } from '@/lib/format';
import { MedicationBadges } from '@/ui/medication-card';
import { profileLabel } from '@/ui/profile-filter';
import { Icon } from '@/ui/icon';
import { AppText, Button, Card, Highlight, ListGroup, ListRow, Notice, Screen, ScreenTitle, SectionTitle } from '@/ui/primitives';

/** Quantas receitas antigas mostrar: o suficiente para conferir, sem virar arquivo. */
const PAST_PRESCRIPTIONS = 3;

function Kv({ k, v, last }: { k: string; v: string; last?: boolean }) {
  const theme = useTheme();
  return (
    <View style={[styles.kv, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border }]}>
      <AppText color="textSecondary">{k}</AppText>
      <AppText variant="bodyStrong" style={{ textAlign: 'right', flexShrink: 1 }}>
        {v}
      </AppText>
    </View>
  );
}

/** T4 — Detalhe do remédio: estoque, receita vigente e anteriores, com os atalhos de compra e renovação (US-22, US-23, US-24, US-26). */
export default function MedicationDetailScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const med = useMedication(Number(id));
  const profiles = useProfiles();
  const prescriptions = usePrescriptions();

  const view = useMemo(() => {
    if (!med) return null;
    return buildMedicationView(med, new Map(profiles.map((p) => [p.id, p])), latestPrescriptionByMedication(prescriptions), new Date());
  }, [med, profiles, prescriptions]);

  const photoUri = useMemo(() => prescriptionPhotoUri(view?.prescription?.photoUri), [view]);

  if (!med || !view) return null;
  const { forecast, renewal, prescription } = view;
  const needsRx = requiresPrescription(med.prescriptionType);
  const past = prescriptions.filter((p) => p.medicationId === med.id && p.id !== prescription?.id).slice(0, PAST_PRESCRIPTIONS);
  const buy = () => router.push(`/remedio/${med.id}/comprar`);
  const renew = () => router.push(`/remedio/${med.id}/nova-receita`);
  const edit = () => router.push(`/remedio/${med.id}/editar`);

  // Tratamento encerrado não compra nem renova: os atalhos somem junto com os lembretes.
  const renewAction =
    needsRx && !med.archived ? (
      <Button title="Já tenho a nova receita" variant="secondary" compact style={styles.noticeAction} onPress={renew} />
    ) : null;

  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <ScreenTitle
        eyebrow={
          <AppText variant="eyebrow" color="textSecondary">
            <AppText variant="eyebrow" style={{ color: view.profile?.color ?? theme.brand }}>
              ●{' '}
            </AppText>
            {profileLabel(view.profile)}
          </AppText>
        }
        title={[med.name, med.strength].filter(Boolean).join(' ')}
        subtitle={`${formatDose(med.doseAmount, med.unit)} · ${formatSchedule(scheduleFromRow(med))}`}
      />
      {med.archived ? (
        <Notice icon="stop" title={`Tratamento encerrado${med.endedOn ? ` em ${formatDateBR(med.endedOn)}` : ''}`} text="Não aparece em Hoje nem gera lembretes." />
      ) : null}
      <MedicationBadges view={view} />

      {renewal?.status === 'EXPIRED' ? (
        <Notice icon="blocked" tone="danger" title={`Receita vencida em ${formatDayMonth(renewal.expiresOn)}`} text="Sem receita nova não será possível comprar.">
          {renewAction}
        </Notice>
      ) : renewal?.status === 'RENEW_SOON' ? (
        <Notice
          icon="prescription"
          tone="danger"
          title={`Receita vence em ${renewal.daysUntilExpiry} ${renewal.daysUntilExpiry === 1 ? 'dia' : 'dias'} (${formatDayMonth(renewal.expiresOn)})`}
          text="Agende a consulta para renovar.">
          {renewAction}
        </Notice>
      ) : null}
      {view.missingPrescription || view.missingStock ? (
        <Notice icon="edit" tone="info" title="Cadastro incompleto" text={[view.missingPrescription && 'falta a receita', view.missingStock && 'falta o estoque'].filter(Boolean).join(' e ')}>
          {med.archived ? null : (
            <View style={styles.noticeActions}>
              {view.missingPrescription ? <Button title="Adicionar receita" variant="secondary" compact onPress={renew} /> : null}
              {view.missingStock ? <Button title="Informar estoque" variant="secondary" compact onPress={edit} /> : null}
            </View>
          )}
        </Notice>
      ) : null}

      {forecast ? (
        <View style={styles.stats}>
          <Card style={styles.stat}>
            <AppText variant="smallStrong" color="textSecondary">
              Estoque
            </AppText>
            <AppText style={styles.statValue}>{formatAmount(med.stockQuantity)}</AppText>
            <AppText variant="small" color="textSecondary">
              {unitLabel(med.unit, med.stockQuantity)}
            </AppText>
          </Card>
          <Card style={styles.stat}>
            <AppText variant="smallStrong" color="textSecondary">
              Dura até
            </AppText>
            <Highlight active={!med.archived}>
              <AppText style={styles.statValue}>
                {forecast.runsOutAt ? formatDayMonth(toLocalDate(forecast.runsOutAt)) : 'o fim'}
              </AppText>
            </Highlight>
            <AppText variant="small" color="textSecondary">
              {forecast.daysRemaining != null ? `${forecast.daysRemaining} ${forecast.daysRemaining === 1 ? 'dia' : 'dias'}` : 'do tratamento'}
            </AppText>
          </Card>
        </View>
      ) : null}

      {med.archived ? null : (
        <Button title="Comprei mais" icon={<Icon name="cart" size={18} color="onBrand" />} style={{ marginTop: Spacing.three }} onPress={buy} />
      )}

      <SectionTitle title="Receita" />
      <Card style={{ paddingVertical: 4 }}>
        <Kv k="Tipo" v={PRESCRIPTION_LABEL[med.prescriptionType]} last={!prescription} />
        {prescription && renewal ? (
          <>
            <Kv k="Emitida em" v={formatDateBR(prescription.issuedOn)} />
            <Kv k="Validade" v={`${prescription.validityDays} dias`} />
            <Kv k="Vence em" v={formatDateBR(renewal.expiresOn)} />
            {prescription.prescriber ? <Kv k="Médico" v={prescription.prescriber} /> : null}
            <Kv k="Avisar com" v={`${med.renewalLeadDays} dias de antecedência`} last />
          </>
        ) : null}
        {photoUri ? (
          <Image source={{ uri: photoUri }} cachePolicy="memory" style={styles.photo} contentFit="cover" accessible accessibilityLabel="Foto da receita atual" />
        ) : null}
      </Card>
      {needsRx && !med.archived ? (
        <Button title="Nova receita" variant="secondary" icon={<Icon name="prescription" size={18} />} style={{ marginTop: Spacing.two }} onPress={renew} />
      ) : null}

      {past.length ? (
        <>
          <SectionTitle title="Receitas anteriores" />
          <ListGroup>
            {past.map((p, i) => (
              <ListRow
                key={p.id}
                title={`Emitida em ${formatDateBR(p.issuedOn)}`}
                subtitle={[`Vencimento em ${formatDateBR(addDaysToLocalDate(p.issuedOn, p.validityDays))}`, p.prescriber].filter(Boolean).join(' · ')}
                last={i === past.length - 1}
              />
            ))}
          </ListGroup>
        </>
      ) : null}

      {med.instructions ? (
        <>
          <SectionTitle title="Observações" />
          <Card>
            <AppText>{med.instructions}</AppText>
          </Card>
        </>
      ) : null}

      <Button
        title="Histórico de doses"
        variant="secondary"
        icon={<Icon name="history" size={18} />}
        style={{ marginTop: Spacing.four }}
        onPress={() => router.push(`/remedio/${med.id}/historico`)}
      />
      <Button title="Editar remédio" variant="ghost" style={{ marginTop: Spacing.two }} onPress={edit} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.three, paddingVertical: 12 },
  noticeAction: { alignSelf: 'flex-start', marginTop: Spacing.two },
  noticeActions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, marginTop: Spacing.two },
  photo: { height: 160, borderRadius: Radius.sm, marginVertical: 12 },
  stats: { flexDirection: 'row', gap: 10, marginTop: 12 },
  stat: { flex: 1, borderRadius: Radius.md },
  statValue: { fontSize: 24, fontWeight: '800', marginTop: 2 },
});
