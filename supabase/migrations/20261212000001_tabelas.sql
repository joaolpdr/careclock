-- CareClock: tabelas, leitura por linha (RLS) e versões. Contrato em docs/SERVIDOR.md.

-- Nada que for criado em public fica acessível sem uma liberação explícita.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;

create schema private;
revoke all on schema private from public, anon, authenticated;

-- Validações usadas nas tabelas -------------------------------------------------

create function private.valid_text(value text, max int) returns boolean
  language sql immutable set search_path = '' as
$$ select value is null or (btrim(value) <> '' and length(value) <= max) $$;

create function private.valid_times(value jsonb) returns boolean
  language plpgsql immutable set search_path = '' as
$$
begin
  if jsonb_typeof(value) is distinct from 'array' then return false; end if;
  if jsonb_array_length(value) not between 1 and 48 then return false; end if;
  return (select bool_and(jsonb_typeof(t) = 'string' and t #>> '{}' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') and count(distinct t) = count(*)
          from jsonb_array_elements(value) t);
end $$;

-- Quantidade: positiva e sem milhares de casas decimais, que só serviriam para inchar a sincronização.
create function private.valid_amount(value numeric) returns boolean
  language sql immutable set search_path = '' as
$$ select value is null or (value > 0 and value <= 100000 and scale(value) <= 20) $$;

create function private.valid_moment(value timestamptz) returns boolean
  language sql immutable set search_path = '' as
$$ select value is null or (value > '2000-01-01Z' and value < '2200-01-01Z') $$;

create function private.valid_day(value date) returns boolean
  language sql immutable set search_path = '' as
$$ select value is null or (value > '1890-01-01' and value < '2200-01-01') $$;

-- Tabelas -----------------------------------------------------------------------

create table public.patients (
  id uuid primary key,
  name text not null check (private.valid_text(name, 120)),
  relationship text check (private.valid_text(relationship, 60)),
  birth_date date check (private.valid_day(birth_date)),
  color text check (private.valid_text(color, 30)),
  time_zone text not null check (private.valid_text(time_zone, 64)),
  version bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.members (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients on delete cascade,
  -- Nulo quando a pessoa apagou a conta: o nome continua no histórico.
  user_id uuid references auth.users on delete set null,
  role text not null check (role in ('PRINCIPAL', 'CAREGIVER')),
  display_name text not null check (private.valid_text(display_name, 60)),
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  version bigint not null,
  unique (patient_id, user_id),
  unique (id, patient_id)
);
create index members_user_idx on public.members (user_id) where removed_at is null;
create unique index members_one_principal on public.members (patient_id) where role = 'PRINCIPAL' and removed_at is null;

create table public.medications (
  id uuid primary key,
  patient_id uuid not null references public.patients on delete cascade,
  name text not null check (private.valid_text(name, 200)),
  active_ingredient text check (private.valid_text(active_ingredient, 500)),
  catalog_id text check (private.valid_text(catalog_id, 100)),
  strength text check (private.valid_text(strength, 200)),
  unit text not null check (unit in ('comprimido', 'capsula', 'ml', 'gota', 'unidade', 'aplicacao')),
  treatment_type text not null check (treatment_type in ('CONTINUOUS', 'TEMPORARY')),
  prescription_type text not null check (prescription_type in ('ISENTO', 'SIMPLES', 'CONTROLE_ESPECIAL', 'ANTIMICROBIANO')),
  starts_at timestamptz not null check (private.valid_moment(starts_at)),
  duration_days int check (duration_days between 1 and 36500),
  schedule_kind text not null check (schedule_kind in ('FIXED_TIMES', 'INTERVAL')),
  schedule_times jsonb,
  interval_hours numeric check (private.valid_amount(interval_hours) and interval_hours <= 8784),
  dose_amount numeric not null check (private.valid_amount(dose_amount)),
  units_per_package numeric check (private.valid_amount(units_per_package)),
  low_stock_lead_days int not null default 7 check (low_stock_lead_days between 0 and 365),
  renewal_lead_days int not null default 7 check (renewal_lead_days between 0 and 365),
  instructions text check (private.valid_text(instructions, 2000)),
  archived boolean not null default false,
  ended_on date check (private.valid_day(ended_on)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  version bigint not null,
  unique (id, patient_id),
  foreign key (updated_by, patient_id) references public.members (id, patient_id),
  check (treatment_type = 'CONTINUOUS' or duration_days is not null),
  check (case schedule_kind when 'FIXED_TIMES' then private.valid_times(schedule_times) else interval_hours is not null end)
);
create index medications_patient_idx on public.medications (patient_id, version);

create table public.prescriptions (
  id uuid primary key,
  patient_id uuid not null,
  medication_id uuid not null,
  issued_on date not null check (private.valid_day(issued_on)),
  validity_days int not null check (validity_days between 1 and 3660),
  prescriber text check (private.valid_text(prescriber, 200)),
  photo_path text,
  -- Hora de cada uma, e não da transação: desempata receitas do mesmo dia enviadas no mesmo lote.
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  version bigint not null,
  foreign key (medication_id, patient_id) references public.medications (id, patient_id) on delete cascade,
  foreign key (created_by, patient_id) references public.members (id, patient_id),
  check (photo_path is null or photo_path = patient_id || '/' || id || '.jpg')
);
create index prescriptions_patient_idx on public.prescriptions (patient_id, version);
create index prescriptions_medication_idx on public.prescriptions (medication_id, patient_id);
create index prescriptions_photo_idx on public.prescriptions (photo_path) where photo_path is not null;

create table public.dose_records (
  id uuid primary key,
  patient_id uuid not null,
  medication_id uuid not null,
  dose_key text not null,
  scheduled_at timestamptz not null check (private.valid_moment(scheduled_at)),
  status text not null check (status in ('TAKEN', 'SKIPPED')),
  amount numeric not null check (private.valid_amount(amount)),
  taken_at timestamptz check (private.valid_moment(taken_at)),
  note text check (private.valid_text(note, 500)),
  recorded_at timestamptz not null check (private.valid_moment(recorded_at)),
  recorded_by uuid not null,
  stock_applied boolean not null,
  -- Momento do desconto. Correções posteriores entram aqui, e não "agora": uma contagem feita depois já as inclui.
  stock_clock bigint,
  version bigint not null,
  unique (id, medication_id, patient_id),
  -- RF-29: um registro por dose, garantido pelo banco mesmo com chamadas simultâneas.
  unique (medication_id, dose_key),
  unique (medication_id, scheduled_at),
  foreign key (medication_id, patient_id) references public.medications (id, patient_id) on delete cascade,
  foreign key (recorded_by, patient_id) references public.members (id, patient_id),
  check ((status = 'TAKEN') = (taken_at is not null)),
  check (status = 'TAKEN' or not stock_applied),
  check (stock_applied = (stock_clock is not null))
);
create index dose_records_patient_idx on public.dose_records (patient_id, version);

create table public.dose_conflicts (
  id uuid primary key,
  patient_id uuid not null,
  medication_id uuid not null,
  dose_record_id uuid not null,
  status text not null check (status in ('TAKEN', 'SKIPPED')),
  amount numeric not null check (private.valid_amount(amount)),
  taken_at timestamptz check (private.valid_moment(taken_at)),
  note text check (private.valid_text(note, 500)),
  recorded_at timestamptz not null check (private.valid_moment(recorded_at)),
  recorded_by uuid not null,
  -- Se a dose for aceita, ela desconta do estoque?
  deducts_stock boolean not null,
  stock_applied boolean not null default false,
  stock_clock bigint,
  resolution text check (resolution in ('KEEP_FIRST', 'USE_SECOND', 'BOTH')),
  -- O registro que perdeu em USE_SECOND, para nada sumir em silêncio.
  replaced jsonb,
  resolved_by uuid,
  resolved_at timestamptz,
  version bigint not null,
  foreign key (dose_record_id, medication_id, patient_id) references public.dose_records (id, medication_id, patient_id) on delete cascade,
  foreign key (recorded_by, patient_id) references public.members (id, patient_id),
  foreign key (resolved_by, patient_id) references public.members (id, patient_id),
  check ((status = 'TAKEN') = (taken_at is not null)),
  check (deducts_stock = (stock_clock is not null)),
  check ((resolution is null) = (resolved_by is null) and (resolution is null) = (resolved_at is null))
);
create index dose_conflicts_patient_idx on public.dose_conflicts (patient_id, version);
create index dose_conflicts_record_idx on public.dose_conflicts (dose_record_id);

create table public.stock_movements (
  id uuid primary key,
  patient_id uuid not null,
  medication_id uuid not null,
  kind text not null check (kind in ('COUNT', 'PURCHASE', 'DOSE')),
  amount numeric not null check (amount = 0 or private.valid_amount(abs(amount))),
  clock bigint not null check (clock > 946684800000),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  version bigint not null,
  foreign key (medication_id, patient_id) references public.medications (id, patient_id) on delete cascade,
  foreign key (created_by, patient_id) references public.members (id, patient_id),
  check (case kind when 'COUNT' then amount >= 0 when 'PURCHASE' then amount > 0 else amount <> 0 end)
);
create index stock_movements_patient_idx on public.stock_movements (patient_id, version);
create index stock_movements_medication_idx on public.stock_movements (medication_id, clock);

create table public.tombstones (
  id uuid primary key,
  patient_id uuid not null references public.patients on delete cascade,
  kind text not null check (kind in ('medication', 'prescription', 'dose_record', 'dose_conflict')),
  deleted_at timestamptz not null default now(),
  deleted_by uuid not null,
  version bigint not null,
  foreign key (deleted_by, patient_id) references public.members (id, patient_id)
);
create index tombstones_patient_idx on public.tombstones (patient_id, version);

-- Fora da API -------------------------------------------------------------------

create table private.invites (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients on delete cascade,
  code_hash bytea not null unique,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '48 hours',
  used_at timestamptz,
  revoked_at timestamptz,
  foreign key (created_by, patient_id) references public.members (id, patient_id)
);
create index invites_patient_idx on private.invites (patient_id);

create table private.invite_attempts (
  user_id uuid not null references auth.users on delete cascade,
  at timestamptz not null default clock_timestamp()
);
create index invite_attempts_user_idx on private.invite_attempts (user_id, at);

-- "Desfazer" já processados: reenviar não pode desfazer o registro que assumiu o lugar.
create table private.undone (
  operation_id uuid primary key,
  patient_id uuid not null references public.patients on delete cascade
);

-- Fotos cuja receita foi apagada. A limpeza dos arquivos é da etapa 7.
create table private.photos_to_delete (
  path text primary key,
  requested_at timestamptz not null default now()
);

-- Ids de pacientes apagados: reutilizar um deles daria acesso às fotos que ainda esperam a limpeza.
create table private.retired_patients (
  id uuid primary key,
  deleted_at timestamptz not null default now()
);

-- Aceite dos termos (docs/CONTA.md, item 1). Uma linha por versão aceita; repetir não muda a data.
create table private.consents (
  user_id uuid not null references auth.users on delete cascade,
  version text not null check (private.valid_text(version, 40)),
  accepted_at timestamptz not null default now(),
  primary key (user_id, version)
);

/*
 * O paciente que é a própria pessoa ("eu"). Fica fora de public de propósito: é da conta, não do paciente,
 * e os outros cuidadores não podem ver. A chave em user_id garante no máximo um por conta.
 * A marca some quando a pessoa deixa de ser principal ativa dele (ver forget_self).
 */
create table private.self_patients (
  user_id uuid primary key references auth.users on delete cascade,
  member_id uuid not null unique references public.members on delete cascade
);

alter table private.consents enable row level security;
alter table private.self_patients enable row level security;
alter table private.retired_patients enable row level security;
alter table private.invites enable row level security;
alter table private.invite_attempts enable row level security;
alter table private.undone enable row level security;
alter table private.photos_to_delete enable row level security;

-- Versões -----------------------------------------------------------------------

-- Numerar trava a linha do paciente até o fim da transação: as versões só aparecem em ordem.
create function private.stamp_version() returns trigger
  language plpgsql security definer set search_path = '' as
$$
begin
  update public.patients set version = version + 1 where id = new.patient_id returning version into new.version;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['members', 'medications', 'prescriptions', 'dose_records', 'dose_conflicts', 'stock_movements', 'tombstones'] loop
    execute format('create trigger stamp_version before insert or update on public.%I for each row execute function private.stamp_version()', t);
  end loop;
end $$;

-- Conta apagada: o convidado sai do cuidado. O principal precisa passar o papel ou apagar o paciente antes.
-- O nome começa com "a" para rodar antes de stamp_version.
create function private.account_deleted() returns trigger
  language plpgsql security definer set search_path = '' as
$$
begin
  if new.removed_at is null then
    if new.role = 'PRINCIPAL' then raise exception 'principal_must_transfer'; end if;
    new.removed_at := now();
  end if;
  return new;
end $$;
create trigger account_deleted before update of user_id on public.members
  for each row when (old.user_id is not null and new.user_id is null) execute function private.account_deleted();

-- Trava os pacientes antes das linhas de members, na mesma ordem de todas as outras funções: sem isso há impasse (deadlock).
create function private.before_account_deletion() returns trigger
  language plpgsql security definer set search_path = '' as
$$
begin
  perform 1 from public.patients where id in (select patient_id from public.members where user_id = old.id) order by id for no key update;
  return old;
end $$;
create trigger before_account_deletion before delete on auth.users
  for each row execute function private.before_account_deletion();

-- Quem sai, é removido, passa o papel ou apaga a conta deixa de ter o paciente como "eu".
-- Voltar a ser principal depois não devolve a marca: senão a conta poderia ficar com dois "eu".
create function private.forget_self() returns trigger
  language plpgsql security definer set search_path = '' as
$$
begin
  delete from private.self_patients where member_id = new.id;
  return null;
end $$;
create trigger forget_self after update on public.members
  for each row when (new.removed_at is not null or new.role <> 'PRINCIPAL' or new.user_id is null)
  execute function private.forget_self();

-- Quem sai do cuidado, por qualquer caminho, leva junto os convites que criou e que ainda estão abertos.
create function private.revoke_invites_of_removed() returns trigger
  language plpgsql security definer set search_path = '' as
$$
begin
  update private.invites set revoked_at = now() where created_by = new.id and used_at is null and revoked_at is null;
  return null;
end $$;
create trigger revoke_invites_of_removed after update on public.members
  for each row when (old.removed_at is null and new.removed_at is not null) execute function private.revoke_invites_of_removed();

create function private.queue_photo() returns trigger
  language plpgsql security definer set search_path = '' as
$$
begin
  insert into private.photos_to_delete (path) values (old.photo_path) on conflict do nothing;
  return null;
end $$;
create trigger queue_photo after delete on public.prescriptions
  for each row when (old.photo_path is not null) execute function private.queue_photo();

create function private.retire_patient() returns trigger
  language plpgsql security definer set search_path = '' as
$$
begin
  insert into private.retired_patients (id) values (old.id) on conflict do nothing;
  return null;
end $$;
create trigger retire_patient after delete on public.patients
  for each row execute function private.retire_patient();

-- Leitura -----------------------------------------------------------------------

create function private.my_patient_ids() returns setof uuid
  language sql stable security definer set search_path = '' as
$$ select patient_id from public.members where user_id = (select auth.uid()) and removed_at is null $$;

do $$
declare t text;
begin
  foreach t in array array['patients', 'members', 'medications', 'prescriptions', 'dose_records', 'dose_conflicts', 'stock_movements', 'tombstones'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy active_members_read on public.%I for select to authenticated using (%I in (select private.my_patient_ids()))',
      t, case t when 'patients' then 'id' else 'patient_id' end);
  end loop;
end $$;

-- A conta de cada cuidador não sai pela API: os outros veem o nome e o papel, nunca o identificador da conta.
-- Sem permissão nessa coluna, `select=*` em members é recusado; o app lê os membros por pull_changes.
revoke select on public.members from authenticated;
grant select (id, patient_id, role, display_name, joined_at, removed_at, version) on public.members to authenticated;

-- Aviso em tempo real: diz só que algo mudou, nunca o quê -----------------------

-- No fim da transação e só para a última versão: um lote com 100 operações gera um aviso, e não centenas.
create function private.announce() returns trigger
  language plpgsql security definer set search_path = '' as
$$
begin
  if exists (select 1 from public.patients where id = new.id and version = new.version) then
    perform realtime.send(jsonb_build_object('version', new.version), 'changed', 'patient:' || new.id, true);
  end if;
  return null;
end $$;
create constraint trigger announce after update on public.patients deferrable initially deferred
  for each row when (old.version is distinct from new.version) execute function private.announce();

create function private.can_listen(topic text) returns boolean
  language sql stable security definer set search_path = '' as
$$ select exists (select 1 from private.my_patient_ids() p where topic = 'patient:' || p) $$;

create policy active_members_listen on realtime.messages for select to authenticated
  using (extension = 'broadcast' and private.can_listen((select realtime.topic())));

-- Fotos -------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('prescriptions', 'prescriptions', false, 5242880, array['image/jpeg']);

create function private.can_access_photo(path text) returns boolean
  language sql stable security definer set search_path = '' as
$$
  select path ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$'
    and exists (select 1 from private.my_patient_ids() p where p::text = split_part(path, '/', 1))
$$;

-- Até 200 arquivos por paciente (cerca de 1 GB). Fotos de receitas excluídas contam até a limpeza da etapa 7.
create function private.can_add_photo(path text) returns boolean
  language sql stable security definer set search_path = '' as
$$
  select private.can_access_photo(path)
    and (select count(*) from storage.objects o where o.bucket_id = 'prescriptions' and o.name like split_part(path, '/', 1) || '/%') < 200
$$;

create function private.photo_in_use(path text) returns boolean
  language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.prescriptions where photo_path = path) $$;

-- Foto ainda sem receita: só quem a enviou ou o principal apaga. Um convidado não some com o arquivo de outro.
create function private.can_delete_photo(path text, uploader text) returns boolean
  language sql stable security definer set search_path = '' as
$$
  select private.can_access_photo(path) and not private.photo_in_use(path)
    and (uploader = (select auth.uid())::text
      or exists (select 1 from public.members m where m.patient_id::text = split_part(path, '/', 1)
                 and m.user_id = (select auth.uid()) and m.removed_at is null and m.role = 'PRINCIPAL'))
$$;

create function private.photo_is_deleted(path text) returns boolean
  language sql stable security definer set search_path = '' as
$$ select exists (select 1 from private.photos_to_delete d where d.path = photo_is_deleted.path) $$;

-- Lista fechada de operações. De fora, de propósito: assinar links (valeriam sem login, mesmo depois de a pessoa
-- ser removida), copiar, mover e os protocolos S3 e TUS.
create policy photos_read on storage.objects for select to authenticated
  using (
    bucket_id = 'prescriptions' and private.can_access_photo(name)
    and (storage.allow_any_operation(array['object.delete', 'object.delete_many'])
      or (storage.allow_any_operation(array['object.get_authenticated', 'object.info_authenticated', 'object.list', 'object.list_v2', 'object.upload'])
        and not private.photo_is_deleted(name)))
  );
create policy photos_add on storage.objects for insert to authenticated
  with check (bucket_id = 'prescriptions' and storage.allow_any_operation(array['object.upload']) and private.can_add_photo(name));
create policy photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'prescriptions' and private.can_delete_photo(name, owner_id));
-- Sem política de update: ninguém substitui nem move um arquivo.

grant execute on function private.my_patient_ids(), private.can_listen(text), private.can_access_photo(text),
  private.can_add_photo(text), private.can_delete_photo(text, text), private.photo_in_use(text), private.photo_is_deleted(text) to authenticated;

-- Porteiro da API ---------------------------------------------------------------

-- A contagem "planejada" vem das estatísticas do banco inteiro e ignora as permissões por linha:
-- revelaria a um estranho, por exemplo, se um nome de remédio existe.
create schema gate;
grant usage on schema gate to anon, authenticated, service_role;

create function gate.check_request() returns void
  language plpgsql stable set search_path = '' as
$$
begin
  if current_setting('request.headers', true)::jsonb ->> 'prefer' ~* 'count\s*=\s*"?(planned|estimated)' then
    raise exception 'forbidden';
  end if;
end $$;
grant execute on function gate.check_request() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'gate.check_request';
notify pgrst, 'reload config';
