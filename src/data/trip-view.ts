import { toMedicationPlan } from '@/db/mappers';
import type { MedicationRow, PrescriptionRow, ProfileRow, TripPackedRow, TripProfileRow, TripRow } from '@/db/schema';
import { addDaysToLocalDate, daysBetween, parseLocalDate, toLocalDate } from '@/domain/dates';
import { prescriptionRenewal, requiresPrescription } from '@/domain/prescription';
import { treatmentEndsAt } from '@/domain/schedule';
import { consumptionBetween, EPSILON } from '@/domain/stock';
import { planTravel } from '@/domain/travel';
import type { LocalDate } from '@/domain/types';
import { startOfLocalDate } from '@/domain/zone';
import { formatAmount, formatDateBR, formatDayMonth, formatDose, parseDateBR } from '@/lib/format';

import { latestPrescriptionByMedication } from './medication-view';
import { packageWords } from './stock-actions';

export type TripPhase = 'UPCOMING' | 'ONGOING' | 'PAST';

/** O que se sabe do estoque. `UNKNOWN` nunca vira falta: a pessoa só não informou (US-11). */
export type TripStock =
  | { kind: 'UNKNOWN' }
  /** `available`: na partida (viagem futura) ou agora (em andamento). */
  | { kind: 'KNOWN'; available: number; shortfall: number };

export interface TripPrescriptionIssue {
  /** Primeiro dia em que a receita NÃO vale mais. */
  expiresOn: LocalDate;
  kind: 'EXPIRED' | 'BEFORE' | 'DURING';
}

export interface TripItem {
  med: MedicationRow;
  profile: ProfileRow;
  /** Viagem futura: a viagem toda + margem. Em andamento: só o que ainda falta tomar + margem. */
  required: number;
  packages: number | null;
  stock: TripStock;
  prescriptionIssue: TripPrescriptionIssue | null;
  /** O tipo exige receita e nenhuma foi cadastrada: não dá para saber se vence. */
  missingPrescription: boolean;
  packed: boolean;
}

export interface TripPending {
  shortages: number;
  prescriptions: number;
  unknownStock: number;
  total: number;
}

export interface TripView {
  trip: TripRow;
  phase: TripPhase;
  people: ProfileRow[];
  /** Da ida à volta, contando os dois dias. */
  days: number;
  /** Vazio em viagem passada: o plano de hoje não diz o que era preciso levar. */
  items: TripItem[];
  packedCount: number;
  pending: TripPending;
  /** Há remédio de controle especial: lembrar da receita na bagagem de mão. */
  hasControlled: boolean;
  /** Só em viagem passada: remédios marcados na mala que ainda estão ativos. */
  packedMeds: MedicationRow[];
}

export interface TripSources {
  profiles: ProfileRow[];
  /** Só os ativos. */
  medications: MedicationRow[];
  /** Da mais recente para a mais antiga. */
  prescriptions: PrescriptionRow[];
  tripProfiles: TripProfileRow[];
  tripPacked: TripPackedRow[];
}

const ceil = (n: number) => Math.ceil(n - EPSILON);

export function tripPhase(trip: Pick<TripRow, 'departureOn' | 'returnOn'>, today: LocalDate): TripPhase {
  if (today < trip.departureOn) return 'UPCOMING';
  return today <= trip.returnOn ? 'ONGOING' : 'PAST';
}

function prescriptionIssue(
  med: MedicationRow,
  prescription: PrescriptionRow | undefined,
  trip: TripRow,
  today: LocalDate,
): TripPrescriptionIssue | null {
  if (!prescription || !requiresPrescription(med.prescriptionType)) return null;
  const { expiresOn } = prescriptionRenewal(prescription, today, med.renewalLeadDays);
  if (expiresOn > trip.returnOn) return null;
  // Tratamento que termina com a receita ainda válida não precisa de receita nova.
  const endsAt = treatmentEndsAt(toMedicationPlan(med));
  if (endsAt && endsAt <= parseLocalDate(expiresOn)) return null;
  const kind = expiresOn <= today ? 'EXPIRED' : expiresOn <= trip.departureOn ? 'BEFORE' : 'DURING';
  return { expiresOn, kind };
}

type Quantity = { required: number; packages: number | null; available: number; shortfall: number };

function quantityFor(med: MedicationRow, trip: TripRow, phase: TripPhase, now: Date): Quantity | null {
  const plan = toMedicationPlan(med);
  if (phase === 'UPCOMING') {
    const [item] = planTravel(
      [{ id: String(med.id), plan, stock: med.stockQuantity, unitsPerPackage: med.unitsPerPackage ?? undefined }],
      trip,
      now,
    );
    return item ? { ...item, available: item.projectedStockAtDeparture } : null;
  }
  // Em andamento, as doses já tomadas saíram do estoque: conta só de agora até a volta + margem.
  const windowEnd = startOfLocalDate(addDaysToLocalDate(trip.returnOn, 1 + trip.marginDays), med.timeZone);
  const required = ceil(consumptionBetween(plan, now, windowEnd));
  if (required === 0) return null;
  return {
    required,
    packages: med.unitsPerPackage ? ceil(required / med.unitsPerPackage) : null,
    available: med.stockQuantity,
    shortfall: Math.max(0, ceil(required - med.stockQuantity)),
  };
}

/** Junta viagem, pessoas, remédios e receitas (RF-23 a RF-26). */
export function buildTripView(trip: TripRow, sources: TripSources, now: Date): TripView {
  const today = toLocalDate(now);
  const phase = tripPhase(trip, today);
  const goingIds = new Set(sources.tripProfiles.filter((r) => r.tripId === trip.id).map((r) => r.profileId));
  const people = sources.profiles.filter((p) => goingIds.has(p.id));
  const packedIds = new Set(sources.tripPacked.filter((r) => r.tripId === trip.id).map((r) => r.medicationId));
  const rx = latestPrescriptionByMedication(sources.prescriptions);

  const items =
    phase === 'PAST'
      ? []
      : people.flatMap((profile) =>
          sources.medications
            .filter((med) => med.profileId === profile.id)
            .flatMap((med): TripItem[] => {
              const quantity = quantityFor(med, trip, phase, now);
              if (!quantity) return [];
              const prescription = rx.get(med.id);
              return [
                {
                  med,
                  profile,
                  required: quantity.required,
                  packages: quantity.packages,
                  stock: med.stockKnown
                    ? { kind: 'KNOWN', available: quantity.available, shortfall: quantity.shortfall }
                    : { kind: 'UNKNOWN' },
                  prescriptionIssue: prescriptionIssue(med, prescription, trip, today),
                  missingPrescription: !prescription && requiresPrescription(med.prescriptionType),
                  packed: packedIds.has(med.id),
                },
              ];
            }),
        );

  const shortages = items.filter((i) => i.stock.kind === 'KNOWN' && i.stock.shortfall > 0).length;
  const unknownStock = items.filter((i) => i.stock.kind === 'UNKNOWN').length;
  const prescriptions = items.filter((i) => i.prescriptionIssue).length;

  return {
    trip,
    phase,
    people,
    days: daysBetween(trip.departureOn, trip.returnOn) + 1,
    items,
    packedCount: items.filter((i) => i.packed).length,
    pending: { shortages, prescriptions, unknownStock, total: shortages + prescriptions + unknownStock },
    hasControlled: items.some((i) => i.med.prescriptionType === 'CONTROLE_ESPECIAL'),
    packedMeds: phase === 'PAST' ? sources.medications.filter((m) => packedIds.has(m.id)) : [],
  };
}

/** Próximas (a mais perto primeiro, com a que está em andamento no topo) e passadas (a mais recente primeiro). */
export function splitTrips<T extends Pick<TripRow, 'departureOn' | 'returnOn'>>(trips: T[], today: LocalDate): { next: T[]; past: T[] } {
  return {
    next: trips.filter((t) => tripPhase(t, today) !== 'PAST').sort((a, b) => a.departureOn.localeCompare(b.departureOn)),
    past: trips.filter((t) => tripPhase(t, today) === 'PAST').sort((a, b) => b.returnOn.localeCompare(a.returnOn)),
  };
}

// ---------------------------------------------------------------- Textos

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const medicationTitle = (med: Pick<MedicationRow, 'name' | 'strength'>) => [med.name, med.strength].filter(Boolean).join(' ');

export function joinNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

export const tripTitle = (trip: Pick<TripRow, 'destination'>) => trip.destination?.trim() || 'Viagem';

/** "Você e Maria". */
export const tripPeople = (view: Pick<TripView, 'people'>) => joinNames(view.people.map((p) => (p.isOwner ? 'Você' : p.name)));

/** "20/12 a 29/12"; com o ano quando não é o atual ou a viagem passa pelo réveillon. */
export function tripDates(trip: Pick<TripRow, 'departureOn' | 'returnOn'>, today: LocalDate): string {
  const year = today.slice(0, 4);
  const sameYear = trip.departureOn.startsWith(year) && trip.returnOn.startsWith(year);
  const format = sameYear ? formatDayMonth : formatDateBR;
  return trip.departureOn === trip.returnOn ? format(trip.departureOn) : `${format(trip.departureOn)} a ${format(trip.returnOn)}`;
}

/** "12 comprimidos · 1 caixa". */
export function itemQuantity({ med, required, packages }: Pick<TripItem, 'med' | 'required' | 'packages'>): string {
  const dose = formatDose(required, med.unit);
  if (packages == null) return dose;
  const words = packageWords(med.unit);
  return `${dose} · ${plural(packages, words.singular, words.plural)}`;
}

export function stockText(stock: TripStock, phase: TripPhase): string {
  if (stock.kind === 'UNKNOWN') return 'Estoque não informado';
  if (stock.shortfall === 0) return 'Estoque suficiente';
  const missing = `${stock.shortfall === 1 ? 'Falta' : 'Faltam'} ${formatAmount(stock.shortfall)}`;
  const available = formatAmount(stock.available);
  return phase === 'UPCOMING' ? `${missing}: na partida você terá ${available}` : `${missing}: você tem ${available} agora`;
}

export function prescriptionText({ kind, expiresOn }: TripPrescriptionIssue, trip: Pick<TripRow, 'departureOn'>): string {
  const day = formatDayMonth(expiresOn);
  if (kind === 'EXPIRED') return `Receita venceu em ${day}`;
  if (kind === 'DURING') return `Receita vence durante a viagem (${day})`;
  return expiresOn === trip.departureOn ? `Receita vence no dia da ida (${day})` : `Receita vence antes da viagem (${day})`;
}

export const pendingLabel = (pending: TripPending) => plural(pending.total, 'pendência', 'pendências');

/** "1 remédio sem estoque suficiente · 2 receitas vencem antes da volta". */
export function pendingSummary({ shortages, prescriptions, unknownStock }: TripPending): string {
  return [
    shortages ? `${plural(shortages, 'remédio', 'remédios')} sem estoque suficiente` : null,
    prescriptions ? plural(prescriptions, 'receita não vale até a volta', 'receitas não valem até a volta') : null,
    unknownStock ? `${plural(unknownStock, 'remédio', 'remédios')} com estoque não informado` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Lista para mandar por mensagem, agrupada por pessoa e com os nomes de verdade (US-30). */
export function tripShareText(view: TripView): string {
  const { trip, items, people, phase, days, hasControlled } = view;
  const dates = trip.departureOn === trip.returnOn ? formatDateBR(trip.departureOn) : `${formatDateBR(trip.departureOn)} a ${formatDateBR(trip.returnOn)}`;
  const margin = trip.marginDays ? ` + ${plural(trip.marginDays, 'dia', 'dias')} de margem` : '';
  const lines = [
    trip.destination?.trim() ? `Remédios da viagem: ${trip.destination.trim()}` : 'Remédios da viagem',
    `${dates} (${plural(days, 'dia', 'dias')}${margin})`,
  ];
  if (phase === 'ONGOING') lines.push('Quantidades de agora até a volta.');
  for (const person of people) {
    const own = items.filter((i) => i.profile.id === person.id);
    if (!own.length) continue;
    lines.push('', person.name);
    for (const item of own) {
      lines.push(`[${item.packed ? 'x' : ' '}] ${medicationTitle(item.med)}: ${itemQuantity(item)}`);
      if (item.stock.kind === 'KNOWN' && item.stock.shortfall > 0) {
        lines.push(`    Falta comprar ${formatDose(item.stock.shortfall, item.med.unit)}`);
      }
      if (item.prescriptionIssue) lines.push(`    ${prescriptionText(item.prescriptionIssue, trip)}`);
    }
  }
  if (hasControlled) lines.push('', 'Controle especial: leve a receita (ou uma cópia) na bagagem de mão.');
  return lines.join('\n');
}

// ---------------------------------------------------------------- Formulário

export const MAX_MARGIN_DAYS = 30;
const MAX_DAYS_AHEAD = 730;

export interface TripForm {
  destination: string;
  departure: string;
  return: string;
  profileIds: number[];
  marginDays: number;
}

export type TripFormErrors = Partial<Record<'departure' | 'return' | 'profiles', string>>;

/** A ida pode ser passada só ao editar (viagem em andamento). */
export function validateTripForm(
  form: TripForm,
  today: LocalDate,
  editing: boolean,
): { errors: TripFormErrors; departureOn: LocalDate | null; returnOn: LocalDate | null } {
  const errors: TripFormErrors = {};
  const departureOn = parseDateBR(form.departure);
  const returnOn = parseDateBR(form.return);
  // Um ano digitado errado faria a conta percorrer séculos de doses.
  const limit = addDaysToLocalDate(today, MAX_DAYS_AHEAD);

  if (!departureOn) errors.departure = 'Use o formato dd/mm/aaaa';
  else if (!editing && departureOn < today) errors.departure = 'A ida não pode ser no passado';
  else if (departureOn > limit) errors.departure = 'Confira o ano da ida';

  if (!returnOn) errors.return = 'Use o formato dd/mm/aaaa';
  else if (departureOn && returnOn < departureOn) errors.return = 'A volta não pode ser antes da ida';
  else if (returnOn > limit) errors.return = 'Confira o ano da volta';

  if (!form.profileIds.length) errors.profiles = 'Escolha quem vai viajar';
  return { errors, departureOn, returnOn };
}
