import { eq } from 'drizzle-orm';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';

import { db } from '@/db/client';
import { createSettingsRepository, SettingKeys, type SettingKey } from '@/db/repositories/settings';
import { appSettings } from '@/db/schema';
import type { AppDatabase } from '@/db/types';
import { DEFAULT_RENEWAL_LEAD_DAYS } from '@/domain/prescription';
import { DEFAULT_LOW_STOCK_LEAD_DAYS } from '@/domain/stock';

export const MAX_LEAD_DAYS = 60;

function parseLeadDays(value: string | undefined, fallback: number): number {
  const days = value ? Number(value) : NaN;
  return Number.isInteger(days) && days >= 0 && days <= MAX_LEAD_DAYS ? days : fallback;
}

/** Antecedências com que um remédio novo é criado (RF-33). */
export function readDefaultLeadDays(database: AppDatabase) {
  const settings = createSettingsRepository(database);
  return {
    renewalLeadDays: parseLeadDays(settings.get(SettingKeys.defaultRenewalLeadDays), DEFAULT_RENEWAL_LEAD_DAYS),
    lowStockLeadDays: parseLeadDays(settings.get(SettingKeys.defaultLowStockLeadDays), DEFAULT_LOW_STOCK_LEAD_DAYS),
  };
}

function useSetting(key: SettingKey): string | undefined {
  return useLiveQuery(db.select().from(appSettings).where(eq(appSettings.key, key))).data[0]?.value;
}

export function useDefaultLeadDays() {
  return {
    renewalLeadDays: parseLeadDays(useSetting(SettingKeys.defaultRenewalLeadDays), DEFAULT_RENEWAL_LEAD_DAYS),
    lowStockLeadDays: parseLeadDays(useSetting(SettingKeys.defaultLowStockLeadDays), DEFAULT_LOW_STOCK_LEAD_DAYS),
  };
}
