import { addDaysToLocalDate, parseLocalDate } from './dates';
import { consumptionBetween, EPSILON } from './stock';
import type { LocalDate, MedicationPlan } from './types';
import { startOfLocalDate } from './zone';

export const DEFAULT_TRAVEL_MARGIN_DAYS = 2;

export interface TravelInput {
  departureOn: LocalDate;
  /** Dia da volta (inclusive). */
  returnOn: LocalDate;
  /** Dias extras de segurança (atrasos, perdas). */
  marginDays: number;
}

export interface TravelMedication {
  id: string;
  plan: MedicationPlan;
  stock: number;
  unitsPerPackage?: number;
}

export interface TravelItem {
  id: string;
  /** Quantidade a levar, arredondada para cima. */
  required: number;
  /** Embalagens equivalentes (null se não informado o tamanho da embalagem). */
  packages: number | null;
  projectedStockAtDeparture: number;
  shortfall: number;
  status: 'OK' | 'INSUFFICIENT';
}

const ceil = (n: number) => Math.ceil(n - EPSILON);

/**
 * Calcula quanto de cada medicamento levar na viagem.
 * Medicamentos sem doses no período (ex.: tratamento já encerrado) são omitidos.
 */
export function planTravel(
  medications: TravelMedication[],
  trip: TravelInput,
  now: Date,
): TravelItem[] {
  if (parseLocalDate(trip.returnOn) < parseLocalDate(trip.departureOn)) throw new Error('Data de volta anterior à partida');
  if (!(trip.marginDays >= 0)) throw new Error(`margem inválida: ${trip.marginDays}`);

  return medications.flatMap((med): TravelItem[] => {
    const departure = startOfLocalDate(trip.departureOn, med.plan.timeZone);
    const windowEnd = startOfLocalDate(addDaysToLocalDate(trip.returnOn, 1 + trip.marginDays), med.plan.timeZone);
    const required = ceil(consumptionBetween(med.plan, departure, windowEnd));
    if (required === 0) return [];

    const consumedBefore = now < departure ? consumptionBetween(med.plan, now, departure) : 0;
    const projectedStockAtDeparture = Math.max(0, med.stock - consumedBefore);
    const shortfall = Math.max(0, ceil(required - projectedStockAtDeparture));

    return [
      {
        id: med.id,
        required,
        packages: med.unitsPerPackage ? ceil(required / med.unitsPerPackage) : null,
        projectedStockAtDeparture,
        shortfall,
        status: shortfall > 0 ? 'INSUFFICIENT' : 'OK',
      },
    ];
  });
}
