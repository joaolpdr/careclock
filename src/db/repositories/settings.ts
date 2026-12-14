import { eq } from 'drizzle-orm';

import { appSettings } from '../schema';
import type { AppDatabase } from '../types';

/** Chaves conhecidas das preferências do aparelho. */
export const SettingKeys = {
  /** ISO do instante em que o titular consentiu com o uso de dados de saúde (LGPD). */
  healthDataConsentAt: 'health_data_consent_at',
  /** Minutos depois do horário para a dose aparecer como atrasada (RF-16). */
  lateToleranceMinutes: 'late_tolerance_minutes',
  /** Antecedência padrão (dias) dos alertas nos remédios novos (RF-33). */
  defaultRenewalLeadDays: 'default_renewal_lead_days',
  defaultLowStockLeadDays: 'default_low_stock_lead_days',
} as const;

export type SettingKey = (typeof SettingKeys)[keyof typeof SettingKeys];

export function createSettingsRepository(db: AppDatabase) {
  return {
    get(key: SettingKey): string | undefined {
      return db.select().from(appSettings).where(eq(appSettings.key, key)).get()?.value;
    },

    set(key: SettingKey, value: string): void {
      db.insert(appSettings)
        .values({ key, value })
        .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } })
        .run();
    },

    remove(key: SettingKey): void {
      db.delete(appSettings).where(eq(appSettings.key, key)).run();
    },
  };
}

export type SettingsRepository = ReturnType<typeof createSettingsRepository>;
