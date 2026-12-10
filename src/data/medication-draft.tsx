import { createContext, useContext, useState, type ReactNode } from 'react';

import type { CatalogEntry } from '@/catalog';
import { DEFAULT_VALIDITY_DAYS } from '@/domain/prescription';
import type { DosageUnit, PrescriptionType, TreatmentType } from '@/domain/types';

/** Rascunho do cadastro em 3 passos (T9 → T10 → T11). Só vai para o banco no "Salvar". */
export interface MedicationDraft {
  profileId: number | null;
  // Passo 1 — qual remédio
  catalogId: string | null;
  name: string;
  strength: string;
  activeIngredient: string | null;
  form: string;
  unit: DosageUnit;
  packageSize: number | null;
  prescriptionType: PrescriptionType;
  /** O tipo de receita veio do catálogo (A5). */
  prescriptionFromCatalog: boolean;
  // Passo 2 — quanto e quando
  doseAmount: number;
  scheduleKind: 'FIXED_TIMES' | 'INTERVAL';
  times: string[];
  intervalHours: number;
  firstDoseTime: string;
  treatmentType: TreatmentType;
  durationDays: number;
  instructions: string;
  // Passo 3 — receita e estoque (opcionais)
  rxLater: boolean;
  rxIssuedOn: string; // dd/mm/aaaa
  rxValidityDays: string;
  stockLater: boolean;
  stockQuantity: string;
}

export const emptyDraft = (profileId: number | null): MedicationDraft => ({
  profileId,
  catalogId: null,
  name: '',
  strength: '',
  activeIngredient: null,
  form: 'Comprimido',
  unit: 'comprimido',
  packageSize: null,
  prescriptionType: 'SIMPLES',
  prescriptionFromCatalog: false,
  doseAmount: 1,
  scheduleKind: 'FIXED_TIMES',
  times: ['08:00'],
  intervalHours: 8,
  firstDoseTime: '08:00',
  treatmentType: 'CONTINUOUS',
  durationDays: 7,
  instructions: '',
  rxLater: false,
  rxIssuedOn: '',
  rxValidityDays: String(DEFAULT_VALIDITY_DAYS.SIMPLES ?? ''),
  stockLater: false,
  stockQuantity: '',
});

/** Pré-preenche forma, embalagem e tipo de receita a partir do catálogo (RF-09). */
export function applyCatalogEntry(draft: MedicationDraft, entry: CatalogEntry): MedicationDraft {
  const validity = DEFAULT_VALIDITY_DAYS[entry.prescriptionType];
  const liquid = entry.unit === 'ml' || entry.unit === 'gota';
  return {
    ...draft,
    catalogId: entry.id,
    name: entry.brand,
    strength: entry.strength,
    activeIngredient: entry.activeIngredient,
    form: entry.form,
    unit: entry.unit,
    packageSize: entry.packageSize,
    prescriptionType: entry.prescriptionType,
    prescriptionFromCatalog: true,
    doseAmount: entry.unit === 'gota' ? 10 : liquid ? 5 : 1,
    rxValidityDays: validity ? String(validity) : '',
    rxLater: entry.prescriptionType === 'ISENTO' ? true : draft.rxLater,
  };
}

interface DraftContextValue {
  draft: MedicationDraft;
  update: (patch: Partial<MedicationDraft>) => void;
  replace: (draft: MedicationDraft) => void;
}

const DraftContext = createContext<DraftContextValue | null>(null);

export function MedicationDraftProvider({ initial, children }: { initial: MedicationDraft; children: ReactNode }) {
  const [draft, setDraft] = useState(initial);
  return (
    <DraftContext.Provider
      value={{ draft, update: (patch) => setDraft((d) => ({ ...d, ...patch })), replace: setDraft }}>
      {children}
    </DraftContext.Provider>
  );
}

export function useMedicationDraft(): DraftContextValue {
  const ctx = useContext(DraftContext);
  if (!ctx) throw new Error('useMedicationDraft fora do MedicationDraftProvider');
  return ctx;
}
