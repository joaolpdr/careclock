import type { CatalogEntry } from '@/catalog';
import { Spacing } from '@/constants/theme';
import { PRESCRIPTION_LABEL } from '@/lib/format';

import { AppText, Badge, Badges, Card } from './primitives';

/** Confirmação da apresentação escolhida (T9 / T9b). */
export function PickedCard({ entry }: { entry: CatalogEntry }) {
  return (
    <Card tone="selected" style={{ marginTop: 12 }}>
      <AppText variant="heading" style={{ fontSize: 20 }}>
        {entry.brand} {entry.strength}
      </AppText>
      <AppText color="textSecondary">{entry.activeIngredient}</AppText>
      <Badges>
        <Badge label={entry.form} />
        <Badge label={entry.packageLabel} />
        <Badge
          label={[entry.stripe, PRESCRIPTION_LABEL[entry.prescriptionType].toLowerCase()].filter(Boolean).join(' · ')}
          tone={entry.prescriptionType === 'CONTROLE_ESPECIAL' ? 'controlled' : 'neutral'}
        />
      </Badges>
      <AppText variant="small" color="textSecondary" style={{ marginTop: Spacing.two }}>
        Preenchido a partir do catálogo. Você pode ajustar nos próximos passos.
      </AppText>
    </Card>
  );
}
