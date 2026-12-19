import type { CatalogEntry } from '@/catalog';
import { Spacing } from '@/constants/theme';
import { PRESCRIPTION_LABEL } from '@/lib/format';

import { Icon } from './icon';
import { AppText, Badge, Badges, Card, Row } from './primitives';

/** Confirmação da apresentação escolhida (T9 / T9b). */
export function PickedCard({ entry }: { entry: CatalogEntry }) {
  return (
    <Card style={{ marginTop: 12 }}>
      <Row gap={6}>
        <Icon name="check" size={15} color="brand" />
        <AppText variant="smallStrong" color="brandStrong">
          Escolhido
        </AppText>
      </Row>
      <AppText variant="heading" style={{ fontSize: 20, marginTop: Spacing.one }}>
        {[entry.brand, entry.strength].filter(Boolean).join(' ')}
      </AppText>
      {entry.activeIngredient ? <AppText color="textSecondary">{entry.activeIngredient}</AppText> : null}
      <Badges>
        {entry.form ? <Badge label={entry.form} /> : null}
        {entry.packageLabel ? <Badge label={entry.packageLabel} /> : null}
        <Badge
          label={[entry.stripe, PRESCRIPTION_LABEL[entry.prescriptionType].toLowerCase()].filter(Boolean).join(' · ')}
        />
      </Badges>
      <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.two }}>
        {entry.packageSize == null
          ? 'Preenchido a partir da lista da ANVISA. Quantos vêm na caixa você informa no passo 3.'
          : 'Preenchido a partir da lista da ANVISA. Você pode ajustar nos próximos passos.'}
      </AppText>
    </Card>
  );
}
