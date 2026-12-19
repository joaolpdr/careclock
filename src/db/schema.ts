import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type {
  DosageUnit,
  LocalDate,
  LocalTime,
  PrescriptionType,
  TreatmentType,
} from '@/domain/types';
import type { StockMovementKind } from '@/domain/stock-ledger';
import type { Operation, Role } from '@/sync/types';

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`);

/** UUID v4 gerado pelo próprio SQLite: vale no app e nos testes, sem dependência nativa. */
export const uuidSql = sql`(lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))))`;

/**
 * Identificador universal da linha, igual em todos os aparelhos (o `id` numérico só vale neste banco).
 * Não use `.default()` aqui: no Drizzle ele vence o `$defaultFn` e todas as linhas ficariam iguais.
 */
const uid = () =>
  text('uid')
    .notNull()
    .$defaultFn(() => uuidSql);

/** Versão da linha no servidor. Nula = o servidor ainda não confirmou (ou o paciente não é sincronizado). */
const version = () => integer('version');

/** Titular e dependentes. */
export const profiles = sqliteTable(
  'profiles',
  {
  id: integer('id').primaryKey({ autoIncrement: true }),
  uid: uid(),
  name: text('name').notNull(),
  isOwner: integer('is_owner', { mode: 'boolean' }).notNull().default(false),
  /** Ex.: "filho", "mãe" — livre, só para dependentes. */
  relationship: text('relationship'),
  birthDate: text('birth_date').$type<LocalDate>(),
  color: text('color'),
  /** Fuso do paciente (IANA). Nulo = segue o aparelho; fixado quando o paciente é compartilhado. */
  timeZone: text('time_zone'),
  createdAt: createdAt(),
  },
  (t) => [uniqueIndex('profiles_uid_idx').on(t.uid)],
);

export const medications = sqliteTable(
  'medications',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    uid: uid(),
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
    /** Resultado dos `stockMovements`, guardado aqui para leitura rápida. Só os repositórios escrevem. */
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
    /** Cópia do fuso do paciente, para calcular as doses sem consultar o perfil. */
    timeZone: text('time_zone'),
    createdAt: createdAt(),
    version: version(),
  },
  (t) => [index('medications_profile_idx').on(t.profileId), uniqueIndex('medications_uid_idx').on(t.uid)],
);

/** Histórico de receitas; a vigente é a de maior `issuedOn`. */
export const prescriptions = sqliteTable(
  'prescriptions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    uid: uid(),
    medicationId: integer('medication_id')
      .notNull()
      .references(() => medications.id, { onDelete: 'cascade' }),
    issuedOn: text('issued_on').$type<LocalDate>().notNull(),
    validityDays: integer('validity_days').notNull(),
    prescriber: text('prescriber'),
    /** Caminho relativo do arquivo neste aparelho. */
    photoUri: text('photo_uri'),
    /** Caminho no servidor. Com ele e sem `photoUri`, a foto ainda precisa ser baixada. */
    photoPath: text('photo_path'),
    createdAt: createdAt(),
    version: version(),
  },
  (t) => [index('prescriptions_medication_idx').on(t.medicationId, t.issuedOn), uniqueIndex('prescriptions_uid_idx').on(t.uid)],
);

/** Preferências do aparelho (chave/valor): consentimento LGPD, etc. */
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export type DoseStatus = 'TAKEN' | 'SKIPPED';

/** Doses tomadas ou puladas. O adiamento fica em `doseSnoozes`: vale só neste aparelho. */
export const doseLogs = sqliteTable(
  'dose_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    uid: uid(),
    medicationId: integer('medication_id')
      .notNull()
      .references(() => medications.id, { onDelete: 'cascade' }),
    /** Identidade da dose (ver `doseKey` no domínio): uma linha por dose, em qualquer fuso. */
    doseKey: text('dose_key').notNull(),
    scheduledAt: integer('scheduled_at', { mode: 'timestamp_ms' }).notNull(),
    recordedAt: integer('recorded_at', { mode: 'timestamp_ms' }).notNull(),
    status: text('status').$type<DoseStatus>().notNull(),
    amount: real('amount').notNull(),
    /** Horário real em que a dose foi dada (RF-14). Só para TAKEN. */
    takenAt: integer('taken_at', { mode: 'timestamp_ms' }),
    /** Motivo opcional de ter pulado a dose (US-17). */
    note: text('note'),
    /** Quem registrou (RNF-11). Sem conta ainda: o perfil do titular do aparelho. */
    recordedByProfileId: integer('recorded_by_profile_id'),
    /** Quem registrou, quando o paciente é sincronizado (`members.uid`). */
    recordedByMember: text('recorded_by_member'),
    /** Movimento que descontou esta dose e a ordem dele. Nulos = não descontou (ou registro antigo). */
    stockUid: text('stock_uid'),
    stockClock: integer('stock_clock'),
    version: version(),
  },
  (t) => [
    uniqueIndex('dose_logs_dose_idx').on(t.medicationId, t.doseKey),
    index('dose_logs_scheduled_idx').on(t.scheduledAt),
    uniqueIndex('dose_logs_uid_idx').on(t.uid),
  ],
);

/** "Lembrar em 10 min": decisão deste aparelho, não vai para os outros cuidadores. */
export const doseSnoozes = sqliteTable(
  'dose_snoozes',
  {
    medicationId: integer('medication_id')
      .notNull()
      .references(() => medications.id, { onDelete: 'cascade' }),
    doseKey: text('dose_key').notNull(),
    scheduledAt: integer('scheduled_at', { mode: 'timestamp_ms' }).notNull(),
    until: integer('until', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.medicationId, t.doseKey] })],
);

/** Movimentos do estoque (ver `foldStock` no domínio). Nunca são alterados, só acrescentados. */
export const stockMovements = sqliteTable(
  'stock_movements',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    uid: uid(),
    medicationId: integer('medication_id')
      .notNull()
      .references(() => medications.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<StockMovementKind>().notNull(),
    amount: real('amount').notNull(),
    clock: integer('clock').notNull(),
    createdAt: createdAt(),
    version: version(),
  },
  (t) => [index('stock_movements_medication_idx').on(t.medicationId, t.clock), uniqueIndex('stock_movements_uid_idx').on(t.uid)],
);

/** Viagens (RF-26). As datas são inclusivas; a margem são os dias extras de segurança. */
export const trips = sqliteTable(
  'trips',
  {
  id: integer('id').primaryKey({ autoIncrement: true }),
  uid: uid(),
  destination: text('destination'),
  departureOn: text('departure_on').$type<LocalDate>().notNull(),
  returnOn: text('return_on').$type<LocalDate>().notNull(),
  marginDays: integer('margin_days').notNull().default(2),
  createdAt: createdAt(),
  },
  (t) => [uniqueIndex('trips_uid_idx').on(t.uid)],
);

/** Quem vai na viagem. */
export const tripProfiles = sqliteTable(
  'trip_profiles',
  {
    tripId: integer('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    profileId: integer('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.tripId, t.profileId] })],
);

/** Checklist da mala: existe a linha = remédio já separado (US-30). */
export const tripPacked = sqliteTable(
  'trip_packed',
  {
    tripId: integer('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    medicationId: integer('medication_id')
      .notNull()
      .references(() => medications.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.tripId, t.medicationId] })],
);

export type TripRow = typeof trips.$inferSelect;
export type NewTripRow = typeof trips.$inferInsert;
export type TripProfileRow = typeof tripProfiles.$inferSelect;
export type TripPackedRow = typeof tripPacked.$inferSelect;

/** Pacientes sincronizados. Quem não está aqui existe só neste aparelho. */
export const syncPatients = sqliteTable('sync_patients', {
  /** Igual a `profiles.uid`. Sem chave estrangeira: a exclusão do paciente ainda precisa ser enviada. */
  patientUid: text('patient_uid').primaryKey(),
  /** Nulo até o servidor confirmar a criação. */
  memberUid: text('member_uid'),
  role: text('role').$type<Role>().notNull(),
  /** Última versão recebida. Zero = receber tudo de novo. */
  cursor: integer('cursor').notNull().default(0),
  /** O servidor diz que este é o paciente "eu" da conta (`my_patients.is_self`): o perfil vira o titular. */
  isSelf: integer('is_self', { mode: 'boolean' }).notNull().default(false),
});

/**
 * A conta deste celular: no máximo uma linha. Fica enquanto houver dados dela aqui, mesmo com a sessão vencida,
 * para saber se quem entra de novo é a mesma pessoa. Sair apaga a linha junto com o resto.
 */
export const account = sqliteTable('account', {
  /** `auth.users.id` no servidor. */
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  /** Versão do aceite já registrada no servidor por este celular. Nula = não se sabe. */
  consentVersion: text('consent_version'),
  createdAt: createdAt(),
});

export type AccountRow = typeof account.$inferSelect;

/** Fila de envio: gravada na mesma transação da mudança que ela descreve. */
export const outbox = sqliteTable(
  'outbox',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    patientUid: text('patient_uid').notNull(),
    operation: text('operation', { mode: 'json' }).$type<Operation>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('outbox_patient_idx').on(t.patientUid, t.id)],
);

/** O que a pessoa precisa saber sobre a sincronização. As telas da etapa 5 leem daqui. */
export const syncEvents = sqliteTable('sync_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  patientUid: text('patient_uid').notNull(),
  kind: text('kind').$type<SyncEventKind>().notNull(),
  /** Operação recusada e resposta: nada que a pessoa registrou some sem ficar guardado aqui. */
  payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  createdAt: createdAt(),
});

export type SyncEventKind = 'already_recorded' | 'conflict' | 'rejected' | 'access_lost' | 'photo_not_sent' | 'not_started';

/** Cuidadores de cada paciente sincronizado, inclusive os que saíram (o histórico mostra o nome). */
export const members = sqliteTable(
  'members',
  {
    uid: text('uid').primaryKey(),
    profileId: integer('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    role: text('role').$type<Role>().notNull(),
    displayName: text('display_name').notNull(),
    removedAt: integer('removed_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('members_profile_idx').on(t.profileId)],
);

/** Segundo registro da mesma dose, vindo do servidor. Só o sincronizador escreve aqui. */
export const doseConflicts = sqliteTable(
  'dose_conflicts',
  {
    uid: text('uid').primaryKey(),
    medicationId: integer('medication_id')
      .notNull()
      .references(() => medications.id, { onDelete: 'cascade' }),
    /** `dose_logs.uid` do primeiro registro. */
    doseLogUid: text('dose_log_uid').notNull(),
    status: text('status').$type<DoseStatus>().notNull(),
    amount: real('amount').notNull(),
    takenAt: integer('taken_at', { mode: 'timestamp_ms' }),
    note: text('note'),
    recordedAt: integer('recorded_at', { mode: 'timestamp_ms' }).notNull(),
    recordedByMember: text('recorded_by_member').notNull(),
    resolution: text('resolution').$type<'KEEP_FIRST' | 'USE_SECOND' | 'BOTH'>(),
    replaced: text('replaced', { mode: 'json' }).$type<Record<string, unknown>>(),
    resolvedByMember: text('resolved_by_member'),
    resolvedAt: integer('resolved_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('dose_conflicts_log_idx').on(t.doseLogUid), index('dose_conflicts_medication_idx').on(t.medicationId)],
);

export type SyncPatientRow = typeof syncPatients.$inferSelect;
export type OutboxRow = typeof outbox.$inferSelect;
export type SyncEventRow = typeof syncEvents.$inferSelect;
export type MemberRow = typeof members.$inferSelect;
export type DoseConflictRow = typeof doseConflicts.$inferSelect;
export type ProfileRow = typeof profiles.$inferSelect;
export type NewProfileRow = typeof profiles.$inferInsert;
export type MedicationRow = typeof medications.$inferSelect;
export type NewMedicationRow = typeof medications.$inferInsert;
export type PrescriptionRow = typeof prescriptions.$inferSelect;
export type NewPrescriptionRow = typeof prescriptions.$inferInsert;
export type DoseLogRow = typeof doseLogs.$inferSelect;
export type DoseSnoozeRow = typeof doseSnoozes.$inferSelect;
export type StockMovementRow = typeof stockMovements.$inferSelect;

/**
 * Catálogo de medicamentos (docs/CATALOGO.md). Dado público da ANVISA/CMED: não entra na fila de sincronização.
 * Cada linha leva a versão da lista; a versão em uso fica em `app_settings` (`catalog_version`). Assim a versão nova
 * entra em lotes, sem travar a tela, e só passa a valer de uma vez quando termina.
 */
export const catalogEntries = sqliteTable(
  'catalog_entries',
  {
    version: text('version').notNull(),
    id: text('id').notNull(),
    brand: text('brand').notNull(),
    activeIngredient: text('active_ingredient').notNull(),
    strength: text('strength').notNull(),
    form: text('form').notNull(),
    unit: text('unit').$type<DosageUnit>().notNull(),
    /** Nula = a lista não diz quantas unidades vêm na caixa (a pessoa digita). */
    packageSize: real('package_size'),
    packageLabel: text('package_label').notNull(),
    manufacturer: text('manufacturer').notNull(),
    generic: integer('generic', { mode: 'boolean' }).notNull(),
    prescriptionType: text('prescription_type').$type<PrescriptionType>().notNull(),
    stripe: text('stripe'),
    barcodes: text('barcodes', { mode: 'json' }).$type<string[]>().notNull(),
    /** 'presentation' (com caixa) ou 'name_only' (só o nome, sem apresentação). */
    kind: text('kind').$type<'presentation' | 'name_only'>().notNull(),
    /** Marca, princípio ativo e concentração sem acento e em minúsculas, para a busca. */
    searchText: text('search_text').notNull(),
    /** Princípio ativo normalizado, para achar os genéricos. */
    ingredientKey: text('ingredient_key').notNull(),
    /** Número da concentração, para ordenar 0,5 mg antes de 2 mg. */
    strengthOrder: real('strength_order'),
  },
  (t) => [primaryKey({ columns: [t.version, t.id] }), index('catalog_entries_ingredient_idx').on(t.version, t.ingredientKey)],
);

/** Códigos de barras do catálogo, sem zeros à esquerda (UPC-A de 12 dígitos = EAN-13 com 0 na frente). */
export const catalogBarcodes = sqliteTable(
  'catalog_barcodes',
  {
    code: text('code').notNull(),
    version: text('version').notNull(),
    entryId: text('entry_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.code, t.version, t.entryId] })],
);

export type CatalogEntryRow = typeof catalogEntries.$inferSelect;
export type NewCatalogEntryRow = typeof catalogEntries.$inferInsert;
