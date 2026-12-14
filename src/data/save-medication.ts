import { db } from '@/db/client';
import { createMedicationRepository } from '@/db/repositories/medications';
import { createProfileRepository } from '@/db/repositories/profiles';
import { createPrescriptionRepository } from '@/db/repositories/prescriptions';
import type { MedicationRow } from '@/db/schema';
import { firstDoseAt } from '@/domain/first-dose';
import { requiresPrescription } from '@/domain/prescription';
import type { Schedule } from '@/domain/types';
import { parseDateBR, parseTimeInput, todayLocal } from '@/lib/format';

import { readDefaultLeadDays } from './alert-defaults';
import type { MedicationDraft } from './medication-draft';

export interface DraftErrors {
  rxIssuedOn?: string;
  rxValidityDays?: string;
  stockQuantity?: string;
}

export function parseQuantity(value: string): number | null {
  const n = Number(value.replace(',', '.').trim());
  return value.trim() && Number.isFinite(n) && n >= 0 ? n : null;
}

export function draftSchedule(draft: MedicationDraft): Schedule {
  return draft.scheduleKind === 'FIXED_TIMES'
    ? { kind: 'FIXED_TIMES', times: draft.times }
    : { kind: 'INTERVAL', intervalHours: draft.intervalHours };
}

/** Validação do passo 3. Receita e estoque só são checados se o usuário não escolheu "Adicionar depois". */
export function validateDraft(draft: MedicationDraft, now: Date = new Date()): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.rxLater && requiresPrescription(draft.prescriptionType)) {
    const issued = parseDateBR(draft.rxIssuedOn);
    if (!issued) errors.rxIssuedOn = 'Use o formato dd/mm/aaaa';
    else if (issued > todayLocal(now)) errors.rxIssuedOn = 'A data de emissão não pode ser no futuro';
    const validity = Number(draft.rxValidityDays);
    if (!(Number.isInteger(validity) && validity > 0)) errors.rxValidityDays = 'Informe a validade em dias';
  }
  if (!draft.stockLater && parseQuantity(draft.stockQuantity) == null) {
    errors.stockQuantity = 'Informe quantos você tem (pode ser 0)';
  }
  return errors;
}

/** Grava o remédio e, se informada, a receita — tudo ou nada. */
export function saveDraft(draft: MedicationDraft, now: Date = new Date()): MedicationRow {
  if (!draft.profileId) throw new Error('Escolha para quem é o remédio');
  const schedule = draftSchedule(draft);
  const reference = parseTimeInput(draft.firstDoseTime) ?? undefined;
  const startsAt = firstDoseAt(schedule, now, reference, createProfileRepository(db).get(draft.profileId)?.timeZone);
  const stock = draft.stockLater ? null : parseQuantity(draft.stockQuantity);
  const withRx = !draft.rxLater && requiresPrescription(draft.prescriptionType);

  return db.transaction((tx) => {
    const meds = createMedicationRepository(tx as unknown as typeof db);
    const rx = createPrescriptionRepository(tx as unknown as typeof db);
    const med = meds.create({
      profileId: draft.profileId!,
      name: draft.name.trim(),
      strength: draft.strength.trim() || null,
      activeIngredient: draft.activeIngredient,
      catalogId: draft.catalogId,
      unit: draft.unit,
      treatmentType: draft.treatmentType,
      prescriptionType: draft.prescriptionType,
      startsAt,
      durationDays: draft.treatmentType === 'TEMPORARY' ? draft.durationDays : null,
      schedule,
      doseAmount: draft.doseAmount,
      stockQuantity: stock ?? 0,
      stockKnown: stock != null,
      unitsPerPackage: draft.packageSize,
      instructions: draft.instructions.trim() || null,
      ...readDefaultLeadDays(tx as unknown as typeof db),
    });
    if (withRx) {
      rx.add({
        medicationId: med.id,
        issuedOn: parseDateBR(draft.rxIssuedOn)!,
        validityDays: Number(draft.rxValidityDays),
      });
    }
    return med;
  });
}
