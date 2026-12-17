-- CareClock: toda escrita passa por aqui. Contrato em docs/SERVIDOR.md.

-- Apoio -------------------------------------------------------------------------

create function private.fail(code text) returns void
  language plpgsql set search_path = '' as
$$ begin raise exception using message = code; end $$;

create function private.current_user_id() returns uuid
  language plpgsql stable set search_path = '' as
$$
declare uid uuid := (select auth.uid());
begin
  if uid is null then perform private.fail('not_authenticated'); end if;
  return uid;
end $$;

/*
 * Porta de entrada de toda mudança num paciente: confere o acesso e trava o paciente até o fim.
 * A conferência se repete depois da trava porque a pessoa pode ter sido removida enquanto esperava.
 */
create function private.enter(p_patient uuid, p_principal boolean default false) returns public.members
  language plpgsql set search_path = '' as
$$
declare
  uid uuid := private.current_user_id();
  me public.members;
begin
  select * into me from public.members where patient_id = p_patient and user_id = uid and removed_at is null;
  if not found then perform private.fail('not_found'); end if;
  perform 1 from public.patients where id = p_patient for no key update;
  select * into me from public.members where patient_id = p_patient and user_id = uid and removed_at is null;
  if not found then perform private.fail('not_found'); end if;
  if p_principal and me.role <> 'PRINCIPAL' then perform private.fail('forbidden'); end if;
  return me;
end $$;

-- De que paciente é este remédio, mesmo que já tenha sido excluído?
create function private.patient_of_medication(p_medication uuid) returns uuid
  language sql stable set search_path = '' as
$$
  select patient_id from public.medications where id = p_medication
  union all
  select patient_id from public.tombstones where id = p_medication and kind = 'medication'
  limit 1
$$;

create function private.is_deleted(p_id uuid, p_patient uuid) returns boolean
  language sql stable set search_path = '' as
$$ select exists (select 1 from public.tombstones where id = p_id and patient_id = p_patient) $$;

create function private.now_ms() returns bigint
  language sql stable set search_path = '' as
$$ select floor(extract(epoch from clock_timestamp()) * 1000)::bigint $$;

-- Um movimento "no futuro" valeria sobre os que vierem depois: uma contagem adiantada engoliria as doses seguintes.
create function private.safe_clock(p_clock bigint, p_medication uuid) returns bigint
  language sql stable set search_path = '' as
$$
  select case when p_clock <= private.now_ms() then p_clock
    else greatest(private.now_ms(), (select max(clock) + 1 from public.stock_movements where medication_id = p_medication)) end
$$;

create function private.check_keys(p_data jsonb, p_allowed text[]) returns void
  language plpgsql set search_path = '' as
$$
begin
  if jsonb_typeof(p_data) is distinct from 'object' then perform private.fail('invalid'); end if;
  if exists (select 1 from jsonb_object_keys(p_data) k where k <> all (p_allowed)) then perform private.fail('invalid'); end if;
end $$;

create function private.check_time_zone(p_zone text) returns void
  language plpgsql set search_path = '' as
$$
begin
  -- Só nomes IANA com região: siglas como "EST" e expressões como "UTC+3" não seguem o calendário local.
  if p_zone is null or (p_zone <> 'UTC' and p_zone not like '%/%') or p_zone like 'posix/%'
     or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_zone) then
    perform private.fail('invalid');
  end if;
end $$;

create function private.dose_key(p_kind text, p_at timestamptz, p_zone text) returns text
  language sql stable set search_path = '' as
$$
  select case p_kind
    when 'FIXED_TIMES' then to_char(p_at at time zone p_zone, 'YYYY-MM-DD"T"HH24:MI')
    else to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') end
$$;

-- Marca que já existe não gasta versão nem gera aviso: o gatilho de versão roda antes do "on conflict".
create function private.bury(p_id uuid, p_kind text, me public.members) returns void
  language sql set search_path = '' as
$$
  insert into public.tombstones (id, patient_id, kind, deleted_by, version)
  select p_id, me.patient_id, p_kind, me.id, 0 where not exists (select 1 from public.tombstones where id = p_id)
  on conflict do nothing
$$;

/*
 * Hora livre para um movimento. O estorno de uma dose entra em `clock - 1` (ver return_dose), então essa hora fica
 * reservada: um desconto de dose só entra onde ela está vazia, e nenhum outro movimento ocupa a de um desconto.
 * Sem isso, o estorno podia empatar com uma contagem e cair do lado errado dela. O app faz o mesmo (src/db/stock.ts).
 * Todas as escritas travam o paciente antes (private.enter): a conferência não corre contra outra.
 */
create function private.free_clock(p_clock bigint, p_medication uuid, p_dose boolean) returns bigint
  language plpgsql stable set search_path = '' as
$$
declare c bigint := p_clock;
begin
  if p_dose then
    -- Um pouco depois, nunca antes: a dose continua depois de tudo o que já vinha antes dela.
    while exists (select 1 from public.stock_movements m where m.medication_id = p_medication
                  and (m.clock in (c - 1, c) or (m.clock = c + 1 and m.kind = 'DOSE' and m.amount < 0))) loop
      c := c + 1;
    end loop;
  else
    -- Um pouco antes: o movimento continua antes da dose cuja hora reservada ele ocuparia.
    while exists (select 1 from public.stock_movements m where m.medication_id = p_medication
                  and m.clock = c + 1 and m.kind = 'DOSE' and m.amount < 0) loop
      c := c - 1;
    end loop;
  end if;
  return c;
end $$;

-- `p_clock` já vem decidido por quem chama (safe_clock e free_clock, ou a hora reservada do estorno).
create function private.move_stock(p_id uuid, p_medication uuid, p_kind text, p_amount numeric, p_clock bigint, me public.members) returns void
  language sql set search_path = '' as
$$
  insert into public.stock_movements (id, patient_id, medication_id, kind, amount, clock, created_by, version)
  values (p_id, me.patient_id, p_medication, p_kind, p_amount, p_clock, me.id, 0)
$$;

/*
 * Devolve uma dose ao estoque logo antes do desconto original, na hora que free_clock deixou livre. Assim o par se anula
 * exatamente: não cria comprimido quando o estoque estava zerado e não altera uma contagem feita depois.
 */
create function private.return_dose(p_id uuid, r public.dose_records, me public.members) returns void
  language sql set search_path = '' as
$$ select private.move_stock(p_id, r.medication_id, 'DOSE', r.amount, r.stock_clock - 1, me) where r.stock_applied $$;

-- Conta -------------------------------------------------------------------------

/*
 * Guarda o aceite dos termos (docs/CONTA.md, item 1). Repetir a mesma versão não faz nada e mantém a data do
 * primeiro aceite. Só pelo rpc direto: o aceite vem da tela, nunca da fila de envio.
 */
create function public.record_consent(p_version text) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare uid uuid := private.current_user_id();
begin
  if p_version is null or not private.valid_text(p_version, 40) then perform private.fail('invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended('consent:' || uid, 0));
  if exists (select 1 from private.consents where user_id = uid and version = p_version) then return jsonb_build_object('status', 'ok'); end if;
  -- Versões distintas sem fim só serviriam para inchar a tabela.
  if (select count(*) from private.consents where user_id = uid) >= 20 then perform private.fail('limit'); end if;
  insert into private.consents (user_id, version) values (uid, p_version);
  return jsonb_build_object('status', 'ok');
exception when foreign_key_violation then
  -- A conta foi apagada enquanto o pedido estava a caminho.
  perform private.fail('not_authenticated');
end $$;

-- Paciente ----------------------------------------------------------------------

/*
 * `p_is_self`: o paciente é a própria pessoa. No máximo um ativo por conta (o segundo dá `self_exists`).
 * Reenviar a criação devolve o mesmo resultado e não muda a marca.
 */
create function public.create_patient(p_id uuid, p_display_name text, p_data jsonb, p_is_self boolean default false) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare
  uid uuid := private.current_user_id();
  existing public.members;
  row public.patients;
  member uuid;
begin
  if not exists (select 1 from private.consents where user_id = uid) then perform private.fail('consent_required'); end if;
  perform private.check_keys(p_data, array['name', 'relationship', 'birth_date', 'color', 'time_zone']);
  perform pg_advisory_xact_lock(hashtextextended('create_patient:' || uid, 0));

  select * into existing from public.members where patient_id = p_id and user_id = uid and removed_at is null and role = 'PRINCIPAL';
  if found then return jsonb_build_object('status', 'ok', 'member_id', existing.id); end if;
  if exists (select 1 from public.patients where id = p_id) or exists (select 1 from private.retired_patients where id = p_id) then perform private.fail('not_found'); end if;
  if (select count(*) from public.members where user_id = uid and role = 'PRINCIPAL' and removed_at is null) >= 20 then perform private.fail('limit'); end if;

  row := jsonb_populate_record(null::public.patients, p_data);
  perform private.check_time_zone(row.time_zone);
  insert into public.patients (id, name, relationship, birth_date, color, time_zone)
    values (p_id, row.name, row.relationship, row.birth_date, row.color, row.time_zone);
  -- A trava acima (por conta) faz duas criações simultâneas com "eu" verem uma à outra.
  if coalesce(p_is_self, false) and exists (select 1 from private.self_patients where user_id = uid) then perform private.fail('self_exists'); end if;
  insert into public.members (patient_id, user_id, role, display_name, version)
    values (p_id, uid, 'PRINCIPAL', p_display_name, 0) returning id into member;
  if coalesce(p_is_self, false) then insert into private.self_patients (user_id, member_id) values (uid, member); end if;
  return jsonb_build_object('status', 'ok', 'member_id', member);
exception when data_exception or integrity_constraint_violation then
  perform private.fail('invalid');
end $$;

create function public.update_patient(p_patient uuid, p_data jsonb) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare row public.patients;
begin
  perform private.enter(p_patient, true);
  perform private.check_keys(p_data, array['name', 'relationship', 'birth_date', 'color', 'time_zone']);
  select * into row from public.patients where id = p_patient;
  row := jsonb_populate_record(row, p_data);
  perform private.check_time_zone(row.time_zone);
  update public.patients set name = row.name, relationship = row.relationship, birth_date = row.birth_date, color = row.color,
    time_zone = row.time_zone, updated_at = now(), version = version + 1 where id = p_patient;
  return jsonb_build_object('status', 'ok');
exception when data_exception or integrity_constraint_violation then
  perform private.fail('invalid');
end $$;

create function public.delete_patient(p_patient uuid) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
begin
  perform private.enter(p_patient, true);
  -- Nesta ordem: quase tudo aponta para members, que só pode sair por último.
  delete from public.medications where patient_id = p_patient;
  delete from public.tombstones where patient_id = p_patient;
  delete from private.invites where patient_id = p_patient;
  delete from public.patients where id = p_patient;
  return jsonb_build_object('status', 'ok');
end $$;

-- Convites ----------------------------------------------------------------------

create function private.hash_code(p_code text) returns bytea
  language sql immutable set search_path = '' as
$$ select sha256(convert_to(upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g')), 'UTF8')) $$;

create function private.random_code() returns text
  language plpgsql volatile set search_path = '' as
$$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  code text := '';
  byte int;
begin
  while length(code) < 8 loop
    byte := get_byte(extensions.gen_random_bytes(1), 0);
    -- 240 = 8 × 30: descartar o resto mantém todas as letras igualmente prováveis.
    if byte < 240 then code := code || substr(alphabet, byte % 30 + 1, 1); end if;
  end loop;
  return code;
end $$;

create function public.create_invite(p_patient uuid) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare
  me public.members := private.enter(p_patient, true);
  code text := private.random_code();
  invite private.invites;
begin
  if (select count(*) from private.invites where patient_id = p_patient and used_at is null and revoked_at is null and expires_at > now()) >= 10 then
    perform private.fail('limit');
  end if;
  insert into private.invites (patient_id, code_hash, created_by) values (p_patient, private.hash_code(code), me.id) returning * into invite;
  return jsonb_build_object('status', 'ok', 'invite_id', invite.id, 'code', substr(code, 1, 4) || '-' || substr(code, 5), 'expires_at', invite.expires_at);
end $$;

create function public.list_invites(p_patient uuid) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
begin
  perform private.enter(p_patient, true);
  return (select coalesce(jsonb_agg(jsonb_build_object('invite_id', id, 'created_at', created_at, 'expires_at', expires_at) order by created_at), '[]')
          from private.invites where patient_id = p_patient and used_at is null and revoked_at is null and expires_at > now());
end $$;

create function public.revoke_invite(p_invite uuid) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
begin
  perform private.enter((select patient_id from private.invites where id = p_invite), true);
  update private.invites set revoked_at = now() where id = p_invite and used_at is null and revoked_at is null;
  return jsonb_build_object('status', 'ok');
end $$;

/*
 * Procura o convite contando os erros da pessoa. Devolve `status` em vez de lançar exceção:
 * uma exceção desfaria a transação, e a tentativa errada deixaria de ser contada.
 */
create function private.find_invite(p_code text, out status text, out invite private.invites)
  language plpgsql set search_path = '' as
$$
declare uid uuid := private.current_user_id();
begin
  -- Uma tentativa por vez: chamadas em paralelo não furam o limite.
  perform pg_advisory_xact_lock(hashtextextended('invite:' || uid, 0));
  delete from private.invite_attempts where user_id = uid and at < clock_timestamp() - interval '1 hour';
  if (select count(*) from private.invite_attempts where user_id = uid) >= 10 then
    status := 'too_many_attempts';
    return;
  end if;
  select * into invite from private.invites i
    where i.code_hash = private.hash_code(p_code) and i.used_at is null and i.revoked_at is null and i.expires_at > clock_timestamp();
  if found then
    status := 'ok';
  else
    status := 'invalid_code';
    insert into private.invite_attempts (user_id) values (uid);
  end if;
end $$;

create function public.preview_invite(p_code text) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare found_invite record;
begin
  select * into found_invite from private.find_invite(p_code);
  if found_invite.status <> 'ok' then return jsonb_build_object('status', found_invite.status); end if;
  return (select jsonb_build_object('status', 'ok', 'patient_name', p.name, 'invited_by', m.display_name)
          from public.patients p, public.members m where p.id = (found_invite.invite).patient_id and m.id = (found_invite.invite).created_by);
end $$;

create function public.accept_invite(p_code text, p_display_name text) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare
  uid uuid := private.current_user_id();
  found_invite record;
  patient uuid;
  me public.members;
begin
  -- Antes de olhar o código: senão o erro diria de graça que o código existe, e a tentativa nem seria contada.
  if not exists (select 1 from private.consents where user_id = uid) then perform private.fail('consent_required'); end if;
  if p_display_name is null or not private.valid_text(p_display_name, 60) then perform private.fail('invalid'); end if;
  select * into found_invite from private.find_invite(p_code);
  if found_invite.status <> 'ok' then return jsonb_build_object('status', found_invite.status); end if;
  patient := (found_invite.invite).patient_id;

  -- A conta antes do paciente, como na exclusão de conta: a ordem igual evita impasse.
  perform 1 from auth.users where id = uid for key share;
  if not found then perform private.fail('not_authenticated'); end if;
  perform 1 from public.patients where id = patient for no key update;
  select * into me from public.members where patient_id = patient and user_id = uid;
  if me.id is not null and me.removed_at is null then
    return jsonb_build_object('status', 'already_member', 'patient_id', patient, 'member_id', me.id);
  end if;
  if (select count(*) from public.members where patient_id = patient and removed_at is null) >= 20 then perform private.fail('limit'); end if;

  -- Já com a trava: só uma pessoa consegue gastar o convite.
  update private.invites set used_at = now() where id = (found_invite.invite).id and used_at is null and revoked_at is null;
  if not found then return jsonb_build_object('status', 'invalid_code'); end if;

  if me.id is null then
    insert into public.members (patient_id, user_id, role, display_name, version) values (patient, uid, 'CAREGIVER', p_display_name, 0) returning * into me;
  else
    update public.members set removed_at = null, joined_at = now(), role = 'CAREGIVER', display_name = p_display_name where id = me.id;
  end if;
  return jsonb_build_object('status', 'ok', 'patient_id', patient, 'member_id', me.id);
end $$;

-- Cuidadores --------------------------------------------------------------------

create function public.remove_member(p_patient uuid, p_member uuid) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare me public.members := private.enter(p_patient, true);
begin
  if p_member = me.id then perform private.fail('forbidden'); end if;
  if not exists (select 1 from public.members where id = p_member and patient_id = p_patient) then perform private.fail('not_found'); end if;
  update public.members set removed_at = now() where id = p_member and removed_at is null;
  return jsonb_build_object('status', 'ok');
end $$;

create function public.leave_patient(p_patient uuid) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare me public.members := private.enter(p_patient);
begin
  if me.role = 'PRINCIPAL' then perform private.fail('forbidden'); end if;
  update public.members set removed_at = now() where id = me.id;
  return jsonb_build_object('status', 'ok');
end $$;

create function public.transfer_principal(p_patient uuid, p_member uuid) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare me public.members := private.enter(p_patient, true);
begin
  if p_member = me.id then perform private.fail('invalid'); end if;
  if not exists (select 1 from public.members where id = p_member and patient_id = p_patient and removed_at is null) then perform private.fail('not_found'); end if;
  update public.members set role = 'CAREGIVER' where id = me.id;
  update public.members set role = 'PRINCIPAL' where id = p_member;
  update private.invites set revoked_at = now() where patient_id = p_patient and used_at is null and revoked_at is null;
  return jsonb_build_object('status', 'ok');
end $$;

-- Remédios, receitas e estoque --------------------------------------------------

create function public.save_medication(p_patient uuid, p_id uuid, p_data jsonb) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare
  me public.members := private.enter(p_patient, true);
  row public.medications;
  is_new boolean;
begin
  perform private.check_keys(p_data, array['name', 'active_ingredient', 'catalog_id', 'strength', 'unit', 'treatment_type', 'prescription_type',
    'starts_at', 'duration_days', 'schedule_kind', 'schedule_times', 'interval_hours', 'dose_amount', 'units_per_package',
    'low_stock_lead_days', 'renewal_lead_days', 'instructions', 'archived', 'ended_on']);
  if private.is_deleted(p_id, p_patient) then return jsonb_build_object('status', 'deleted'); end if;

  select * into row from public.medications where id = p_id;
  is_new := not found;
  if not is_new and row.patient_id <> p_patient then perform private.fail('not_found'); end if;
  if is_new then
    if (select count(*) from public.medications where patient_id = p_patient) >= 500 then perform private.fail('limit'); end if;
    row := jsonb_populate_record(null::public.medications, '{"low_stock_lead_days": 7, "renewal_lead_days": 7, "archived": false}' || p_data);
  else
    row := jsonb_populate_record(row, p_data);
  end if;
  if row.schedule_kind = 'FIXED_TIMES' then row.interval_hours := null; else row.schedule_times := null; end if;

  if is_new then
    row.id := p_id; row.patient_id := p_patient; row.created_at := now(); row.updated_at := now(); row.updated_by := me.id; row.version := 0;
    insert into public.medications select row.*;
  else
    update public.medications set name = row.name, active_ingredient = row.active_ingredient, catalog_id = row.catalog_id, strength = row.strength,
      unit = row.unit, treatment_type = row.treatment_type, prescription_type = row.prescription_type, starts_at = row.starts_at,
      duration_days = row.duration_days, schedule_kind = row.schedule_kind, schedule_times = row.schedule_times, interval_hours = row.interval_hours,
      dose_amount = row.dose_amount, units_per_package = row.units_per_package, low_stock_lead_days = row.low_stock_lead_days,
      renewal_lead_days = row.renewal_lead_days, instructions = row.instructions, archived = row.archived, ended_on = row.ended_on,
      updated_at = now(), updated_by = me.id where id = p_id;
  end if;
  return jsonb_build_object('status', 'ok');
exception when data_exception or integrity_constraint_violation then
  perform private.fail('invalid');
end $$;

create function public.delete_medication(p_id uuid) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare me public.members := private.enter(private.patient_of_medication(p_id), true);
begin
  delete from public.medications where id = p_id;
  if found then perform private.bury(p_id, 'medication', me); end if;
  return jsonb_build_object('status', 'ok');
end $$;

create function public.add_prescription(p_id uuid, p_medication uuid, p_issued_on date, p_validity_days int, p_prescriber text, p_photo_path text) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare
  me public.members := private.enter(private.patient_of_medication(p_medication));
  existing public.prescriptions;
begin
  if private.is_deleted(p_medication, me.patient_id) or private.is_deleted(p_id, me.patient_id) then return jsonb_build_object('status', 'deleted'); end if;
  select * into existing from public.prescriptions where id = p_id;
  if found then
    if existing.medication_id <> p_medication then perform private.fail('not_found'); end if;
    return jsonb_build_object('status', 'ok');
  end if;
  insert into public.prescriptions (id, patient_id, medication_id, issued_on, validity_days, prescriber, photo_path, created_by, version)
    values (p_id, me.patient_id, p_medication, p_issued_on, p_validity_days, p_prescriber, p_photo_path, me.id, 0);
  return jsonb_build_object('status', 'ok');
exception when data_exception or integrity_constraint_violation then
  perform private.fail('invalid');
end $$;

create function public.delete_prescription(p_id uuid) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare me public.members := private.enter((
  select patient_id from public.prescriptions where id = p_id
  union all select patient_id from public.tombstones where id = p_id and kind = 'prescription' limit 1), true);
begin
  delete from public.prescriptions where id = p_id;
  if found then perform private.bury(p_id, 'prescription', me); end if;
  return jsonb_build_object('status', 'ok');
end $$;

create function public.add_stock_movement(p_id uuid, p_medication uuid, p_kind text, p_amount numeric, p_clock bigint) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare
  me public.members := private.enter(private.patient_of_medication(p_medication));
  existing public.stock_movements;
begin
  if p_kind is null or p_kind not in ('COUNT', 'PURCHASE') then perform private.fail('invalid'); end if;
  if p_kind = 'COUNT' and me.role <> 'PRINCIPAL' then perform private.fail('forbidden'); end if;
  if private.is_deleted(p_medication, me.patient_id) then return jsonb_build_object('status', 'deleted'); end if;
  select * into existing from public.stock_movements where id = p_id;
  if found then
    if existing.medication_id <> p_medication then perform private.fail('not_found'); end if;
    return jsonb_build_object('status', 'ok');
  end if;
  perform private.move_stock(p_id, p_medication, p_kind, p_amount, private.free_clock(private.safe_clock(p_clock, p_medication), p_medication, false), me);
  return jsonb_build_object('status', 'ok');
exception when data_exception or integrity_constraint_violation then
  perform private.fail('invalid');
end $$;

-- Doses -------------------------------------------------------------------------

create function public.record_dose(p_id uuid, p_medication uuid, p_scheduled_at timestamptz, p_status text, p_amount numeric, p_taken_at timestamptz,
  p_note text, p_recorded_at timestamptz, p_movement_id uuid, p_clock bigint, p_offline boolean) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare
  me public.members := private.enter(private.patient_of_medication(p_medication));
  med public.medications;
  first public.dose_records;
  second public.dose_conflicts;
  key text;
  taken timestamptz := case when p_status = 'TAKEN' then p_taken_at end;
  recorded timestamptz := least(p_recorded_at, now());
  deducts boolean := p_status = 'TAKEN' and p_movement_id is not null;
  clock bigint := case when deducts then private.safe_clock(case when p_offline or p_clock > private.now_ms() - 300000 then p_clock end, p_medication) end;
begin
  if p_status is null or p_status not in ('TAKEN', 'SKIPPED') or p_offline is null or (p_status = 'TAKEN' and p_taken_at is null)
     or p_recorded_at is null or p_scheduled_at is null or p_amount is null
     or p_scheduled_at > now() + interval '2 days' or taken > now() + interval '2 days' then
    perform private.fail('invalid');
  end if;
  if private.is_deleted(p_medication, me.patient_id) or private.is_deleted(p_id, me.patient_id) then return jsonb_build_object('status', 'deleted'); end if;

  -- Reenvio do mesmo registro.
  select * into first from public.dose_records where id = p_id;
  if found then
    if first.medication_id <> p_medication then perform private.fail('not_found'); end if;
    -- Mesmo id para outra dose: responder "ok" faria a segunda sumir sem aviso.
    if first.scheduled_at <> p_scheduled_at then perform private.fail('invalid'); end if;
    return jsonb_build_object('status', 'ok', 'record_id', first.id);
  end if;
  select * into second from public.dose_conflicts where id = p_id;
  if found then
    if second.medication_id <> p_medication then perform private.fail('not_found'); end if;
    -- Alguém já decidiu: repetir "conflict" faria a pergunta voltar para quem reenviou.
    if second.resolution is not null then
      return jsonb_build_object('status', 'already_resolved', 'conflict_id', second.id, 'record_id', second.dose_record_id, 'resolution', second.resolution);
    end if;
    return jsonb_build_object('status', 'conflict', 'conflict_id', second.id, 'record_id', second.dose_record_id);
  end if;

  select * into med from public.medications where id = p_medication;
  key := private.dose_key(med.schedule_kind, p_scheduled_at, (select time_zone from public.patients where id = me.patient_id));
  -- Pelo instante também: o esquema pode ter trocado de "horários fixos" para "a cada X horas" depois do registro.
  select * into first from public.dose_records where medication_id = p_medication and (dose_key = key or scheduled_at = p_scheduled_at)
    order by (dose_key = key) desc limit 1;

  -- Com internet, a dose é de agora: vem depois de tudo o que já está aqui, mesmo com o relógio do aparelho um pouco atrasado.
  if not p_offline then
    clock := greatest(clock, (select max(m.clock) + 1 from public.stock_movements m where m.medication_id = p_medication and deducts));
  end if;
  if deducts then clock := private.free_clock(clock, p_medication, true); end if;

  if first.id is null then
    insert into public.dose_records (id, patient_id, medication_id, dose_key, scheduled_at, status, amount, taken_at, note, recorded_at, recorded_by, stock_applied, stock_clock, version)
      values (p_id, me.patient_id, p_medication, key, p_scheduled_at, p_status, p_amount, taken, p_note, recorded, me.id, deducts, clock, 0);
    if deducts then perform private.move_stock(p_movement_id, p_medication, 'DOSE', -p_amount, clock, me); end if;
    return jsonb_build_object('status', 'ok', 'record_id', p_id);
  end if;

  if not p_offline or (p_status = 'SKIPPED' and first.status = 'SKIPPED') then
    return jsonb_build_object('status', 'already_recorded', 'record_id', first.id, 'recorded_by', first.recorded_by,
      'recorded_by_name', (select display_name from public.members where id = first.recorded_by),
      'record_status', first.status, 'taken_at', first.taken_at, 'recorded_at', first.recorded_at);
  end if;

  -- O app nunca decide sozinho (D5): o segundo registro fica guardado até alguém responder.
  insert into public.dose_conflicts (id, patient_id, medication_id, dose_record_id, status, amount, taken_at, note, recorded_at, recorded_by, deducts_stock, stock_clock, version)
    values (p_id, me.patient_id, p_medication, first.id, p_status, p_amount, taken, p_note, recorded, me.id, deducts, clock, 0);
  return jsonb_build_object('status', 'conflict', 'conflict_id', p_id, 'record_id', first.id);
exception when data_exception or integrity_constraint_violation then
  perform private.fail('invalid');
end $$;

create function public.undo_dose(p_record uuid, p_movement_id uuid) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare
  me public.members := private.enter((
    select patient_id from public.dose_records where id = p_record
    union all select patient_id from public.dose_conflicts where id = p_record
    union all select patient_id from public.tombstones where id = p_record and kind in ('dose_record', 'dose_conflict') limit 1));
  record public.dose_records;
  other public.dose_conflicts;
begin
  if p_movement_id is null then perform private.fail('invalid'); end if;
  if exists (select 1 from private.undone where operation_id = p_movement_id and patient_id = me.patient_id) then
    return jsonb_build_object('status', 'ok');
  end if;
  select * into record from public.dose_records where id = p_record;
  if not found then
    select * into other from public.dose_conflicts where id = p_record;
    if found then
      -- Segundo registro que a própria pessoa desfez antes de alguém decidir: sai, sem virar pergunta.
      if other.resolution is not null then perform private.fail('not_found'); end if;
      if other.recorded_by <> me.id then perform private.fail('forbidden'); end if;
      delete from public.dose_conflicts where id = p_record;
      perform private.bury(p_record, 'dose_conflict', me);
    end if;
    return jsonb_build_object('status', 'ok');
  end if;
  -- Depois de USE_SECOND só o principal: senão um convidado viraria autor da dose de outro e a apagaria.
  if me.role <> 'PRINCIPAL' and (record.recorded_by <> me.id
     or exists (select 1 from public.dose_conflicts where dose_record_id = p_record and resolution = 'USE_SECOND')) then
    perform private.fail('forbidden');
  end if;
  if exists (select 1 from public.dose_conflicts where dose_record_id = p_record and resolution is null) then
    return jsonb_build_object('status', 'conflict_open');
  end if;

  insert into private.undone (operation_id, patient_id) values (p_movement_id, me.patient_id);
  perform private.return_dose(p_movement_id, record, me);

  select * into other from public.dose_conflicts where dose_record_id = p_record and resolution = 'BOTH' order by recorded_at, id limit 1;
  if found then
    -- A dose foi dada duas vezes e só uma foi desfeita: a outra continua valendo.
    update public.dose_records set status = other.status, amount = other.amount, taken_at = other.taken_at, note = other.note,
      recorded_at = other.recorded_at, recorded_by = other.recorded_by, stock_applied = other.stock_applied,
      stock_clock = other.stock_clock where id = p_record;
    delete from public.dose_conflicts where id = other.id;
    perform private.bury(other.id, 'dose_conflict', me);
  else
    -- Os conflitos já decididos saem junto, cada um com a sua marca.
    perform private.bury(c.id, 'dose_conflict', me) from public.dose_conflicts c where c.dose_record_id = p_record;
    delete from public.dose_records where id = p_record;
    perform private.bury(p_record, 'dose_record', me);
  end if;
  return jsonb_build_object('status', 'ok');
exception when data_exception or integrity_constraint_violation then
  perform private.fail('invalid');
end $$;

create function public.resolve_conflict(p_conflict uuid, p_resolution text) returns jsonb
  language plpgsql security definer set search_path = '' as
$$
declare
  me public.members := private.enter((select patient_id from public.dose_conflicts where id = p_conflict));
  second public.dose_conflicts;
  first public.dose_records;
begin
  if p_resolution is null or p_resolution not in ('KEEP_FIRST', 'USE_SECOND', 'BOTH') then perform private.fail('invalid'); end if;
  select * into second from public.dose_conflicts where id = p_conflict;
  if not found then perform private.fail('not_found'); end if;
  if second.resolution is not null then return jsonb_build_object('status', 'already_resolved', 'resolution', second.resolution); end if;
  select * into first from public.dose_records where id = second.dose_record_id;

  if p_resolution = 'BOTH' then
    if first.status <> 'TAKEN' or second.status <> 'TAKEN' then perform private.fail('invalid'); end if;
  elsif p_resolution = 'USE_SECOND' then
    perform private.return_dose(gen_random_uuid(), first, me);
  end if;
  -- O desconto do segundo só entra agora: a hora dele pode ter sido ocupada enquanto ninguém decidia.
  if p_resolution <> 'KEEP_FIRST' and second.deducts_stock then
    second.stock_clock := private.free_clock(second.stock_clock, first.medication_id, true);
  end if;
  if p_resolution = 'USE_SECOND' then
    update public.dose_records set status = second.status, amount = second.amount, taken_at = second.taken_at, note = second.note,
      recorded_at = second.recorded_at, recorded_by = second.recorded_by, stock_applied = second.deducts_stock,
      stock_clock = second.stock_clock where id = first.id;
  end if;
  if p_resolution <> 'KEEP_FIRST' and second.deducts_stock then
    perform private.move_stock(gen_random_uuid(), first.medication_id, 'DOSE', -second.amount, second.stock_clock, me);
  end if;
  update public.dose_conflicts set resolution = p_resolution, resolved_by = me.id, resolved_at = now(),
    stock_applied = p_resolution <> 'KEEP_FIRST' and second.deducts_stock, stock_clock = second.stock_clock,
    replaced = case when p_resolution = 'USE_SECOND' then to_jsonb(first) - array['patient_id', 'medication_id', 'version'] end
    where id = p_conflict;
  return jsonb_build_object('status', 'ok', 'resolution', p_resolution);
end $$;

-- Sincronização -----------------------------------------------------------------

-- SECURITY DEFINER só para ler a marca de "eu" em private; o filtro pela pessoa está na consulta.
create function public.my_patients() returns jsonb
  language plpgsql stable security definer set search_path = '' as
$$
declare uid uuid := private.current_user_id();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('patient_id', p.id, 'member_id', m.id, 'role', m.role, 'version', p.version,
      'is_self', exists (select 1 from private.self_patients s where s.member_id = m.id and s.user_id = uid)) order by p.created_at, p.id), '[]')
  from public.patients p join public.members m on m.patient_id = p.id
  where m.user_id = uid and m.removed_at is null);
end $$;

-- STABLE: todas as consultas enxergam o mesmo instante do banco, então a página nunca mistura estados.
create function public.pull_changes(p_patient uuid, p_after bigint) returns jsonb
  language plpgsql stable security invoker set search_path = '' as
$$
declare
  patient public.patients;
  since bigint := greatest(coalesce(p_after, 0), 0);
  upto bigint;
  result jsonb;
  t text;
  rows jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated'; end if;
  select * into patient from public.patients where id = p_patient;
  if not found then raise exception 'not_found'; end if;
  upto := least(since + 500, patient.version);
  result := jsonb_build_object('patient', to_jsonb(patient), 'version', patient.version, 'next', upto, 'done', upto >= patient.version);
  foreach t in array array['members', 'medications', 'prescriptions', 'dose_records', 'dose_conflicts', 'stock_movements', 'tombstones'] loop
    -- Remédios e membros sem o teto da página: uma dose nunca chega antes do remédio dela nem do autor.
    -- members sem user_id: a conta de cada cuidador não sai do servidor (nem há permissão de ler essa coluna).
    execute format('select coalesce(jsonb_agg(to_jsonb(r) order by r.version), ''[]'') from %s r where r.patient_id = $1 and r.version > $2 and r.version <= $3',
      case t when 'members' then '(select id, patient_id, role, display_name, joined_at, removed_at, version from public.members)'
             else format('public.%I', t) end)
      into rows using p_patient, since, case when t in ('members', 'medications') then patient.version else upto end;
    result := result || jsonb_build_object(t, rows);
  end loop;
  return result;
end $$;

/*
 * Envia várias operações de uma vez, na ordem. Cada uma roda como a própria pessoa (security invoker) e pode ser
 * recusada sozinha; falhas que não são do contrato (impasse, tempo esgotado) derrubam o lote, que é reenviado inteiro.
 */
create function public.push(p_operations jsonb) returns jsonb
  language plpgsql security invoker set search_path = '' as
$$
declare
  op jsonb;
  a jsonb;
  result jsonb;
  results jsonb := '[]';
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated'; end if;
  if jsonb_typeof(p_operations) is distinct from 'array' or jsonb_array_length(p_operations) > 100 then raise exception 'invalid'; end if;
  for op in select value from jsonb_array_elements(p_operations) loop
    a := op -> 'args';
    begin
      result := case op ->> 'fn'
        when 'create_patient' then public.create_patient((a ->> 'p_id')::uuid, a ->> 'p_display_name', a -> 'p_data', coalesce((a ->> 'p_is_self')::boolean, false))
        when 'update_patient' then public.update_patient((a ->> 'p_patient')::uuid, a -> 'p_data')
        when 'delete_patient' then public.delete_patient((a ->> 'p_patient')::uuid)
        when 'leave_patient' then public.leave_patient((a ->> 'p_patient')::uuid)
        when 'save_medication' then public.save_medication((a ->> 'p_patient')::uuid, (a ->> 'p_id')::uuid, a -> 'p_data')
        when 'delete_medication' then public.delete_medication((a ->> 'p_id')::uuid)
        when 'add_prescription' then public.add_prescription((a ->> 'p_id')::uuid, (a ->> 'p_medication')::uuid, (a ->> 'p_issued_on')::date,
          (a ->> 'p_validity_days')::int, a ->> 'p_prescriber', a ->> 'p_photo_path')
        when 'delete_prescription' then public.delete_prescription((a ->> 'p_id')::uuid)
        when 'add_stock_movement' then public.add_stock_movement((a ->> 'p_id')::uuid, (a ->> 'p_medication')::uuid, a ->> 'p_kind',
          (a ->> 'p_amount')::numeric, (a ->> 'p_clock')::bigint)
        when 'record_dose' then public.record_dose((a ->> 'p_id')::uuid, (a ->> 'p_medication')::uuid, (a ->> 'p_scheduled_at')::timestamptz,
          a ->> 'p_status', (a ->> 'p_amount')::numeric, (a ->> 'p_taken_at')::timestamptz, a ->> 'p_note', (a ->> 'p_recorded_at')::timestamptz,
          (a ->> 'p_movement_id')::uuid, (a ->> 'p_clock')::bigint, (a ->> 'p_offline')::boolean)
        when 'undo_dose' then public.undo_dose((a ->> 'p_record')::uuid, (a ->> 'p_movement_id')::uuid)
        when 'resolve_conflict' then public.resolve_conflict((a ->> 'p_conflict')::uuid, a ->> 'p_resolution')
        else '{"error": "invalid"}'
      end;
    exception
      when raise_exception then result := jsonb_build_object('error', sqlerrm);
      when data_exception or integrity_constraint_violation then result := '{"error": "invalid"}';
    end;
    results := results || jsonb_build_array(result);
  end loop;
  return results;
end $$;

-- Quem pode chamar --------------------------------------------------------------

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.record_consent(text),
  public.create_patient(uuid, text, jsonb, boolean), public.update_patient(uuid, jsonb), public.delete_patient(uuid),
  public.create_invite(uuid), public.list_invites(uuid), public.revoke_invite(uuid), public.preview_invite(text), public.accept_invite(text, text),
  public.remove_member(uuid, uuid), public.leave_patient(uuid), public.transfer_principal(uuid, uuid),
  public.save_medication(uuid, uuid, jsonb), public.delete_medication(uuid),
  public.add_prescription(uuid, uuid, date, int, text, text), public.delete_prescription(uuid),
  public.add_stock_movement(uuid, uuid, text, numeric, bigint),
  public.record_dose(uuid, uuid, timestamptz, text, numeric, timestamptz, text, timestamptz, uuid, bigint, boolean),
  public.undo_dose(uuid, uuid), public.resolve_conflict(uuid, text),
  public.my_patients(), public.pull_changes(uuid, bigint), public.push(jsonb)
to authenticated;
