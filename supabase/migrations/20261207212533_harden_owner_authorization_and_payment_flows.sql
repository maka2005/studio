-- Make owner authorization NULL-safe and record team password resets as an
-- auditable workflow because Supabase Auth updates cannot share a DB transaction.

create or replace function public.owner_tenant(p_slug text) returns uuid
language plpgsql stable security definer set search_path=public as $$
declare t uuid; actor_role text;
begin
  select id into t from public.tenants where slug=p_slug and archived_at is null;
  if t is null then raise exception 'forbidden'; end if;
  actor_role := public.member_role(t);
  if actor_role is null or actor_role not in ('owner','manager') then raise exception 'forbidden'; end if;
  return t;
end $$;

create or replace function public.owner_tenant_owner(p_slug text) returns uuid
language plpgsql stable security definer set search_path=public as $$
declare t uuid;
begin
  select id into t from public.tenants where slug=p_slug;
  if t is null or public.member_role(t) is distinct from 'owner' then raise exception 'forbidden'; end if;
  return t;
end $$;

create or replace function public.owner_booking_tenant(p_booking uuid) returns uuid
language plpgsql security definer set search_path=public as $$
declare t uuid; actor_role text;
begin
  select tenant_id into t from public.bookings where id=p_booking;
  if t is null then raise exception 'forbidden'; end if;
  actor_role := public.member_role(t);
  if actor_role is null or actor_role not in ('owner','manager') then raise exception 'forbidden'; end if;
  return t;
end $$;

create or replace function public.owner_unblock(p_id uuid) returns void
language plpgsql security definer set search_path=public as $$
declare t uuid; actor_role text;
begin
  select tenant_id into t from public.resource_occupancies where id=p_id and kind='block';
  if t is null then raise exception 'forbidden'; end if;
  actor_role := public.member_role(t);
  if actor_role is null or actor_role not in ('owner','manager') then raise exception 'forbidden'; end if;
  delete from public.resource_occupancies where id=p_id;
end $$;

create or replace function public.owner_telegram_unlink(p_id uuid) returns void
language plpgsql security definer set search_path=public as $$
declare t uuid; actor_role text;
begin
  select tenant_id into t from public.telegram_links where id=p_id;
  if t is null then raise exception 'forbidden'; end if;
  actor_role := public.member_role(t);
  if actor_role is null or actor_role not in ('owner','manager') then raise exception 'forbidden'; end if;
  delete from public.telegram_links where id=p_id;
end $$;

-- Validate every payment field at the database boundary as well as in the API.
create or replace function public.platform_create_payment(p_actor uuid,p_key text,p_tenant uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare
  pid uuid; sid uuid; fingerprint text; existing public.saas_payments;
  raw_amount text; amount int; amount_big bigint; period_start timestamptz; period_end timestamptz;
  received_at timestamptz; payment_method text;
begin
  perform public.platform_assert(p_actor);
  if p is null or jsonb_typeof(p)<>'object' then raise exception 'bad_request'; end if;
  if not exists(select 1 from public.tenants where id=p_tenant) then raise exception 'not_found'; end if;

  raw_amount := p->>'amount_kzt';
  if raw_amount is null or raw_amount !~ '^[1-9][0-9]{0,9}$' then raise exception 'bad_amount'; end if;
  amount_big := raw_amount::bigint;
  if amount_big > 2147483647 then raise exception 'bad_amount'; end if;
  amount := amount_big::int;

  begin
    period_start := (p->>'period_start')::timestamptz;
    period_end := (p->>'period_end')::timestamptz;
  exception when others then
    raise exception 'bad_period';
  end;
  if period_start is null or period_end is null or period_end <= period_start then raise exception 'bad_period'; end if;

  payment_method := coalesce(nullif(p->>'method',''),'other');
  if payment_method not in ('cash','kaspi','transfer','card','other') then raise exception 'bad_method'; end if;
  begin
    received_at := coalesce(nullif(p->>'received_at','')::timestamptz,now());
  exception when others then
    raise exception 'bad_received_at';
  end;
  if length(coalesce(p->>'note','')) > 2000 then raise exception 'bad_note'; end if;

  fingerprint := md5(jsonb_build_object('tenant_id',p_tenant,'payload',p)::text);
  select * into existing from public.saas_payments where idempotency_key=p_key;
  if found then
    if existing.tenant_id<>p_tenant or existing.created_by is distinct from p_actor or existing.request_fingerprint<>fingerprint then raise exception 'idempotency_conflict'; end if;
    return jsonb_build_object('id',existing.id,'status',existing.status,'replayed',true);
  end if;
  select id into sid from public.subscriptions where tenant_id=p_tenant
    order by (status in ('trial','active','grace','suspended')) desc,created_at desc limit 1;
  insert into public.saas_payments(tenant_id,subscription_id,amount_kzt,period_start,period_end,method,received_at,note,created_by,request_fingerprint,idempotency_key)
  values(p_tenant,sid,amount,period_start,period_end,payment_method,received_at,nullif(p->>'note',''),p_actor,fingerprint,p_key)
  returning id into pid;
  perform public.platform_log(p_actor,'payment.create',p_tenant,jsonb_build_object('payment_id',pid,'amount_kzt',amount));
  return jsonb_build_object('id',pid,'status','pending');
end $$;

create or replace function public.owner_team_password_reset_audit(
  p_slug text,p_actor uuid,p_user uuid,p_status text
) returns void
language plpgsql security definer set search_path=public,auth as $$
declare t uuid; mail text;
begin
  if p_status is null or p_status not in ('started','completed','failed') then raise exception 'bad_status'; end if;
  if not public.owner_team_can_reset(p_slug,p_actor,p_user) then raise exception 'forbidden'; end if;
  select id into t from public.tenants where slug=p_slug;
  select email into mail from auth.users where id=p_user;
  insert into public.admin_audit_events(tenant_id,actor_id,entity,entity_id,action,details)
  values(t,p_actor,'team',p_user,'password_reset_'||p_status,jsonb_build_object('email',mail));
end $$;

revoke all on function public.owner_team_password_reset_audit(text,uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function public.owner_team_password_reset_audit(text,uuid,uuid,text)
  to service_role;
