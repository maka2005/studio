-- Fast owner-created bookings: search known customers and book a chosen resource.
create or replace function public.owner_search_customers(
  p_slug text, p_query text, p_limit integer default 8
)
returns table(customer_name text, customer_phone text, car text, last_seen timestamptz)
language plpgsql stable security definer set search_path=public as $$
declare
  v_tenant uuid;
  v_query text := lower(btrim(coalesce(p_query, '')));
  v_digits text := regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g');
begin
  v_tenant := public.owner_tenant(p_slug);
  if length(v_query) < 2 then return; end if;
  return query
  select recent.customer_name, recent.customer_phone, recent.car, recent.starts_at
  from (
    select distinct on (regexp_replace(b.customer_phone, '[^0-9]', '', 'g'))
      b.customer_name, b.customer_phone, b.car, b.starts_at,
      regexp_replace(b.customer_phone, '[^0-9]', '', 'g') as phone_digits
    from public.bookings b
    where b.tenant_id = v_tenant
      and b.customer_name <> 'Удалено'
      and nullif(regexp_replace(b.customer_phone, '[^0-9]', '', 'g'), '') is not null
    order by regexp_replace(b.customer_phone, '[^0-9]', '', 'g'), b.starts_at desc
  ) recent
  where position(v_query in lower(recent.customer_name)) > 0
     or (length(v_digits) >= 2 and recent.phone_digits like v_digits || '%')
  order by recent.starts_at desc
  limit greatest(1, least(coalesce(p_limit, 8), 20));
end
$$;
revoke all on function public.owner_search_customers(text, text, integer) from public, anon;
grant execute on function public.owner_search_customers(text, text, integer) to authenticated;

create or replace function public.owner_resource_slots(
  p_slug text, p_service uuid, p_resource uuid, p_day date
)
returns table(slot timestamptz, free boolean)
language plpgsql stable security definer set search_path=public as $$
declare
  v_tenant uuid;
  v_duration integer;
  v_buffer integer;
begin
  v_tenant := public.owner_tenant(p_slug);
  if not exists(select 1 from public.resources r where r.tenant_id = v_tenant and r.id = p_resource) then
    raise exception 'resource_not_found';
  end if;
  select s.duration_minutes, t.buffer_minutes into v_duration, v_buffer
  from public.services s join public.tenants t on t.id = s.tenant_id
  where s.id = p_service and s.tenant_id = v_tenant and s.active;
  if v_duration is null then return; end if;
  return query
    select g.slot,
      g.free and not exists (
        select 1 from public.resource_occupancies o
        where o.tenant_id = v_tenant and o.resource_id = p_resource
          and o.during && tstzrange(g.slot, g.slot + make_interval(mins => v_duration + v_buffer), '[)')
      )
    from public.get_slots(p_slug, p_service, p_day) g;
end
$$;
revoke all on function public.owner_resource_slots(text, uuid, uuid, date) from public, anon;
grant execute on function public.owner_resource_slots(text, uuid, uuid, date) to authenticated;

-- Keep the legacy six-argument RPC for existing clients. The new overload reserves
-- the selected resource in the same transaction as the booking and its triggers.
create or replace function public.owner_create_booking(
  p_slug text, p_service uuid, p_start timestamptz, p_name text,
  p_phone text, p_car text, p_resource uuid
)
returns uuid
language plpgsql security definer set search_path=public, extensions as $$
declare
  v_tenant uuid;
  v_service public.services;
  v_id uuid := gen_random_uuid();
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_end timestamptz;
begin
  v_tenant := public.owner_tenant(p_slug);
  select * into v_service from public.services s
  where s.id = p_service and s.tenant_id = v_tenant and s.active;
  if not found then raise exception 'service_not_found'; end if;
  if not exists(select 1 from public.resources r where r.id = p_resource and r.tenant_id = v_tenant) then
    raise exception 'resource_not_found';
  end if;
  if length(btrim(coalesce(p_name, ''))) not between 1 and 80 then raise exception 'bad_name'; end if;
  if length(btrim(coalesce(p_phone, ''))) not between 10 and 18
     or btrim(p_phone) !~ '^[+]?[0-9[:space:]()-]+$'
     or length(regexp_replace(p_phone, '[^0-9]', '', 'g')) not between 10 and 15 then raise exception 'bad_phone'; end if;
  if length(btrim(coalesce(p_car, ''))) not between 2 and 60 then raise exception 'bad_car'; end if;
  if p_start is null or p_start < now() then raise exception 'past_start'; end if;
  v_end := p_start + make_interval(mins => v_service.duration_minutes);

  insert into public.bookings(
    id, tenant_id, service_id, resource_id, starts_at, ends_at, price_cents, duration_minutes,
    customer_name, customer_phone, car, token_hash, idempotency_key, consent_at, consent_version
  ) values (
    v_id, v_tenant, p_service, p_resource, p_start, v_end, v_service.price_cents, v_service.duration_minutes,
    btrim(p_name), btrim(p_phone), btrim(p_car), digest(v_token, 'sha256'), gen_random_uuid()::text, now(), 'staff'
  );

  insert into public.resource_occupancies(tenant_id, resource_id, booking_id, kind, during)
  select v_tenant, p_resource, v_id, 'booking', tstzrange(p_start, v_end + make_interval(mins => t.buffer_minutes), '[)')
  from public.tenants t where t.id = v_tenant;
  return v_id;
exception when exclusion_violation then
  raise exception 'slot_taken';
end
$$;
revoke all on function public.owner_create_booking(text, uuid, timestamptz, text, text, text, uuid) from public, anon;
grant execute on function public.owner_create_booking(text, uuid, timestamptz, text, text, text, uuid) to authenticated;

notify pgrst, 'reload schema';
