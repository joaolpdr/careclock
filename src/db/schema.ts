import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type {
  DosageUnit,
  LocalDate,
  LocalTime,
  PrescriptionType,
  TreatmentType,
} from '@/domain/types';

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`);

/** Titular e dependentes. */
export const profiles = sqliteTable('profiles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  isOwner: integer('is_owner', { mode: 'boolean' }).notNull().default(false),
  /** Ex.: "filho", "mãe" — livre, só para dependentes. */
  relationship: text('relationship'),
  birthDate: text('birth_date').$type<LocalDate>(),
  color: text('color'),
  createdAt: createdAt(),
});

export const medications = sqliteTable(
  'medications',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Princípio ativo, normalizado em minúsculas (usado no aviso de duplicidade). */
    activeIngredient: text('active_ingredient'),
    /** Apresentação do catálogo de onde o cadastro veio (null = digitado à mão). */
    catalogId: text('catalog_id'),
    /** Concentração, ex.: "50 mcg", "850 mg". */
    strength: text('strength'),
    unit: text('unit').$type<DosageUnit>().notNull(),
    treatmentType: text('treatment_type').$type<TreatmentType>().notNull(),
    prescriptionType: text('prescription_type').$type<PrescriptionType>().notNull(),
    startsAt: integer('starts_at', { mode: 'timestamp_ms' }).notNull(),
    durationDays: integer('duration_days'),
    scheduleKind: text('schedule_kind').$type<'FIXED_TIMES' | 'INTERVAL'>().notNull(),
    scheduleTimes: text('schedule_times', { mode: 'json' }).$type<LocalTime[]>(),
    intervalHours: real('interval_hours'),
    doseAmount: real('dose_amount').notNull(),
    stockQuantity: real('stock_quantity').notNull().default(0),
    /** false enquanto o usuário não informou o estoque ("Adicionar depois", US-11). */
    stockKnown: integer('stock_known', { mode: 'boolean' }).notNull().default(true),
    unitsPerPackage: real('units_per_package'),
    lowStockLeadDays: integer('low_stock_lead_days').notNull().default(7),
    renewalLeadDays: integer('renewal_lead_days').notNull().default(7),
    instructions: text('instructions'),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    /** Dia em que o tratamento foi encerrado (preenchido junto com `archived`). */
    endedOn: text('ended_on').$type<LocalDate>(),
    createdAt: createdAt(),
  },
  (t) => [index('medications_profile_idx').on(t.profileId)],
);

/** Histórico de receitas; a vigente é a de maior `issuedOn`. */
export const prescriptions = sqliteTable(
  'prescriptions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    medicationId: integer('medication_id')
      .notNull()
      .references(() => medications.id, { onDelete: 'cascade' }),
    issuedOn: text('issued_on').$type<LocalDate>().notNull(),
    validityDays: integer('validity_days').notNull(),
    prescriber: text('prescriber'),
    photoUri: text('photo_uri'),
    createdAt: createdAt(),
  },
  (t) => [index('prescriptions_medication_idx').on(t.medicationId, t.issuedOn)],
);

/** Preferências do aparelho (chave/valor): consentimento LGPD, etc. */
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export type DoseStatus = 'TAKEN' | 'SKIPPED' | 'SNOOZED';

export const doseLogs = sqliteTable(
  'dose_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    medicationId: integer('medication_id')
      .notNull()
      .references(() => medications.id, { onDelete: 'cascade' }),
    scheduledAt: integer('scheduled_at', { mode: 'timestamp_ms' }).notNull(),
    recordedAt: integer('recorded_at', { mode: 'timestamp_ms' }).notNull(),
    status: text('status').$type<DoseStatus>().notNull(),
    amount: real('amount').notNull(),
    /** Horário real em que a dose foi dada (RF-14). Só para TAKEN. */
    takenAt: integer('taken_at', { mode: 'timestamp_ms' }),
    /** Até quando a dose foi adiada. Só para SNOOZED. */
    snoozedUntil: integer('snoozed_until', { mode: 'timestamp_ms' }),
    /** Motivo opcional de ter pulado a dose (US-17). */
    note: text('note'),
    /** Quem registrou (RNF-11). Sem conta ainda: o perfil do titular do aparelho. */
    recordedByProfileId: integer('recorded_by_profile_id'),
  },
  (t) => [uniqueIndex('dose_logs_unique_idx').on(t.medicationId, t.scheduledAt)],
);

export type ProfileRow = typeof profiles.$inferSelect;
export type NewProfileRow = typeof profiles.$inferInsert;
export type MedicationRow = typeof medications.$inferSelect;
export type NewMedicationRow = typeof medications.$inferInsert;
export type PrescriptionRow = typeof prescriptions.$inferSelect;
export type NewPrescriptionRow = typeof prescriptions.$inferInsert;
export type DoseLogRow = typeof doseLogs.$inferSelect;
