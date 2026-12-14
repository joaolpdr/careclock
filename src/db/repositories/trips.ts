import { and, eq } from 'drizzle-orm';

import { parseLocalDate } from '@/domain/dates';

import { tripPacked, tripProfiles, trips, type NewTripRow, type TripRow } from '../schema';
import type { AppDatabase } from '../types';

export type TripInput = Omit<NewTripRow, 'id' | 'uid' | 'createdAt'> & { profileIds: number[] };

function assertValidTrip({ departureOn, returnOn, marginDays, profileIds }: TripInput) {
  if (parseLocalDate(returnOn) < parseLocalDate(departureOn)) throw new Error('A volta não pode ser antes da ida');
  if (marginDays != null && !(marginDays >= 0)) throw new Error('A margem não pode ser negativa');
  if (profileIds.length === 0) throw new Error('Escolha quem vai viajar');
}

export function createTripRepository(db: AppDatabase) {
  const setProfiles = (tx: AppDatabase, tripId: number, profileIds: number[]) => {
    tx.delete(tripProfiles).where(eq(tripProfiles.tripId, tripId)).run();
    tx.insert(tripProfiles)
      .values([...new Set(profileIds)].map((profileId) => ({ tripId, profileId })))
      .run();
  };

  return {
    get(id: number): TripRow | undefined {
      return db.select().from(trips).where(eq(trips.id, id)).get();
    },

    profileIds(id: number): number[] {
      return db.select().from(tripProfiles).where(eq(tripProfiles.tripId, id)).all().map((r) => r.profileId);
    },

    create(input: TripInput): TripRow {
      assertValidTrip(input);
      const { profileIds, ...row } = input;
      return db.transaction((tx) => {
        const trip = tx.insert(trips).values(row).returning().get();
        setProfiles(tx as unknown as AppDatabase, trip.id, profileIds);
        return trip;
      });
    },

    /** Troca datas, margem e quem vai. A mala já separada continua marcada. */
    update(id: number, input: TripInput): TripRow {
      assertValidTrip(input);
      const { profileIds, ...row } = input;
      return db.transaction((tx) => {
        const trip = tx.update(trips).set(row).where(eq(trips.id, id)).returning().get();
        if (!trip) throw new Error('Viagem não encontrada');
        setProfiles(tx as unknown as AppDatabase, id, profileIds);
        return trip;
      });
    },

    remove(id: number): void {
      db.delete(trips).where(eq(trips.id, id)).run();
    },

    packedIds(id: number): number[] {
      return db.select().from(tripPacked).where(eq(tripPacked.tripId, id)).all().map((r) => r.medicationId);
    },

    setPacked(tripId: number, medicationId: number, packed: boolean): void {
      if (packed) db.insert(tripPacked).values({ tripId, medicationId }).onConflictDoNothing().run();
      else
        db.delete(tripPacked)
          .where(and(eq(tripPacked.tripId, tripId), eq(tripPacked.medicationId, medicationId)))
          .run();
    },
  };
}

export type TripRepository = ReturnType<typeof createTripRepository>;
