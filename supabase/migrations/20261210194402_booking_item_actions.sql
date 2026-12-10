-- Let customers manage one appointment row when a booking token contains
-- several services. The token remains the capability secret; the UUID only
-- selects one row already owned by that token.

create or replace function public.cancel_booking_item(p_token text, p_booking_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, auth, pg_temp
as $$
declare
  v_booking public.bookings;
  v_tenant public.tenants;
begin
  if p_token is null or p_token !~ '^[A-Fa-f0-9]{32,128}$' or p_booking_id is null then
    raise exception 'not_found';
  end if;

  select b.* into v_booking
  from public.bookings b
  where b.id = p_booking_id
    and b.token_hash = extensions.digest(p_token, 'sha256')
  for update;
  if not found then raise exception 'not_found'; end if;
  if v_booking.status = 'cancelled' then return true; end if;

  select t.* into v_tenant from public.tenants t where t.id = v_booking.tenant_id;
  if v_booking.status <> 'booked'
     or v_booking.starts_at - now() <
       make_interval(hours => coalesce((v_tenant.config->>'cancel_hours')::int, 24)) then
    raise exception 'too_late';
  end if;

  update public.bookings b set status = 'cancelled' where b.id = p_booking_id;
  delete from public.resource_occupancies o where o.booking_id = p_booking_id;
  return true;
end;
$$;
revoke all on function public.cancel_booking_item(text, uuid) from public, anon, authenticated;
grant execute on function public.cancel_booking_item(text, uuid) to service_role;

create or replace function public.reschedule_booking_item(p_token text, p_booking_id uuid, p_start timestamptz)
returns table(booking_id uuid, starts_at timestamptz, ends_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, auth, pg_temp
as $$
declare
  v_booking public.bookings;
  v_tenant public.tenants;
  v_resource record;
  v_end timestamptz;
  v_placed boolean := false;
begin
  if p_token is null or p_token !~ '^[A-Fa-f0-9]{32,128}$' or p_booking_id is null then
    raise exception 'not_found';
  end if;

  select b.* into v_booking
  from public.bookings b
  where b.id = p_booking_id
    and b.token_hash = extensions.digest(p_token, 'sha256')
    and b.status = 'booked'
  for update;
  if not found then raise exception 'not_found'; end if;

  select t.* into v_tenant from public.tenants t where t.id = v_booking.tenant_id;
  if coalesce((v_tenant.config->>'client_reschedule_enabled')::boolean, true) <> true then
    raise exception 'feature_disabled';
  end if;
  if p_start is null or p_start <= now() then raise exception 'past_start'; end if;
  if v_booking.starts_at - now() <
     make_interval(hours => coalesce((v_tenant.config->>'reschedule_hours')::int, 2)) then
    raise exception 'too_late';
  end if;
  if not exists (
    select 1 from public.get_slots(v_tenant.slug, v_booking.service_id,
      (p_start at time zone v_tenant.timezone)::date) g
    where g.slot = p_start and g.free
  ) then
    raise exception 'invalid_slot';
  end if;

  v_end := p_start + make_interval(mins => v_booking.duration_minutes);
  for v_resource in
    select r.id from public.resources r where r.tenant_id = v_tenant.id
    order by (r.id <> v_booking.resource_id), r.name
  loop
    begin
      update public.resource_occupancies o
      set resource_id = v_resource.id,
          during = tstzrange(p_start,
            v_end + make_interval(mins => coalesce(v_tenant.buffer_minutes, 0)), '[)')
      where o.booking_id = p_booking_id;
      update public.bookings b
      set resource_id = v_resource.id, starts_at = p_start, ends_at = v_end
      where b.id = p_booking_id;
      v_placed := true;
      exit;
    exception when exclusion_violation then
      null;
    end;
  end loop;
  if not v_placed then raise exception 'slot_taken'; end if;

  insert into public.notification_jobs(tenant_id, kind, booking_id, dedupe_key, payload)
  values(v_tenant.id, 'booking_rescheduled', p_booking_id,
    'rescheduled:' || p_booking_id::text || ':' || p_start::text,
    jsonb_build_object('old_start', v_booking.starts_at, 'new_start', p_start,
      'token', p_token, 'service_id', v_booking.service_id, 'slug', v_tenant.slug))
  on conflict (dedupe_key) do update
    set payload = excluded.payload, status = 'pending', attempts = 0,
        run_after = now(), lease_until = null, last_error = null;

  booking_id := p_booking_id;
  starts_at := p_start;
  ends_at := v_end;
  return next;
end;
$$;
revoke all on function public.reschedule_booking_item(text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.reschedule_booking_item(text, uuid, timestamptz) to service_role;

notify pgrst, 'reload schema';
