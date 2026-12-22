-- Keep multi-service booking validation aligned with the slot picker, including
-- dated schedule exceptions and breaks. Full-visit rescheduling temporarily
-- releases the visit's old occupancies inside the transaction so its new rows
-- do not conflict with later rows that are still at the old times.

create or replace function public.visit_start_in_hours(
  p_tenant public.tenants, p_service uuid, p_start timestamptz
)
returns boolean
language plpgsql stable security definer set search_path=public,extensions as $$
declare
  v_duration int;
  v_day date;
  v_hours jsonb;
  v_day_start timestamptz;
  v_day_end timestamptz;
begin
  if p_start is null then return false; end if;

  select s.duration_minutes into v_duration
  from public.services s
  where s.id = p_service and s.tenant_id = p_tenant.id and s.active;
  if v_duration is null then return false; end if;

  v_day := (p_start at time zone p_tenant.timezone)::date;
  v_hours := public.effective_day_hours(p_tenant.id, v_day);
  if v_hours is null or jsonb_typeof(v_hours) <> 'array' then
    return false;
  end if;
  if jsonb_array_length(v_hours) <> 2 then
    return false;
  end if;

  v_day_start := (v_day + (v_hours->>0)::time)::timestamp at time zone p_tenant.timezone;
  v_day_end := (v_day + (v_hours->>1)::time)::timestamp at time zone p_tenant.timezone;
  if p_start <= now() or p_start < v_day_start
     or p_start + make_interval(mins => v_duration) > v_day_end then
    return false;
  end if;

  return not public.slot_in_break(p_tenant.id, p_start, v_duration);
end
$$;
revoke all on function public.visit_start_in_hours(public.tenants,uuid,timestamptz)
  from public,anon,authenticated;
grant execute on function public.visit_start_in_hours(public.tenants,uuid,timestamptz)
  to service_role;

create or replace function public.reschedule_booking(p_token text, p_start timestamptz)
returns table(booking_id uuid, starts_at timestamptz, ends_at timestamptz)
language plpgsql security definer set search_path=public,extensions as $$
declare
  b bookings;
  first_booking bookings;
  tn tenants;
  resource record;
  v_delta interval;
  v_new_start timestamptz;
  v_new_end timestamptz;
  v_placed boolean;
begin
  if p_token is null or p_token !~ '^[A-Fa-f0-9]{32,128}$' then
    raise exception 'not_found';
  end if;
  select * into first_booking from bookings
  where token_hash = digest(p_token, 'sha256') and status = 'booked'
  order by starts_at limit 1 for update;
  if not found then raise exception 'not_found'; end if;
  select * into tn from tenants where id = first_booking.tenant_id;

  if coalesce((tn.config->>'client_reschedule_enabled')::bool, true) <> true then
    raise exception 'feature_disabled';
  end if;
  if p_start is null or p_start <= now() then raise exception 'past_start'; end if;
  if first_booking.starts_at - now() <
     make_interval(hours => coalesce((tn.config->>'reschedule_hours')::int, 2)) then
    raise exception 'too_late';
  end if;
  if not exists (
    select 1 from get_slots(tn.slug, first_booking.service_id,
      (p_start at time zone tn.timezone)::date) g
    where g.slot = p_start
  ) then raise exception 'invalid_slot'; end if;

  v_delta := p_start - first_booking.starts_at;

  -- Lock the whole visit, then remove its old occupancy rows before placing
  -- any moved row. The transaction restores them automatically on failure.
  perform 1 from bookings
  where token_hash = digest(p_token, 'sha256') and status = 'booked'
  order by starts_at
  for update;
  delete from resource_occupancies
  where booking_id in (
    select id from bookings
    where token_hash = digest(p_token, 'sha256') and status = 'booked'
  );

  for b in
    select * from bookings
    where token_hash = digest(p_token, 'sha256') and status = 'booked'
    order by starts_at
  loop
    v_new_start := b.starts_at + v_delta;
    v_new_end := v_new_start + make_interval(mins => b.duration_minutes);
    if b.id <> first_booking.id
       and not public.visit_start_in_hours(tn, b.service_id, v_new_start) then
      raise exception 'invalid_slot';
    end if;
    v_placed := false;
    for resource in
      select rs.id from resources rs where rs.tenant_id = tn.id
      order by (rs.id <> b.resource_id), rs.name
    loop
      begin
        insert into resource_occupancies(tenant_id,resource_id,booking_id,kind,during)
        values(tn.id,resource.id,b.id,'booking',tstzrange(
          v_new_start,
          v_new_end + make_interval(mins => coalesce(tn.buffer_minutes, 0)),
          '[)'
        ));
        update bookings
        set resource_id = resource.id, starts_at = v_new_start, ends_at = v_new_end
        where id = b.id;
        v_placed := true;
        exit;
      exception when exclusion_violation then null;
      end;
    end loop;
    if not v_placed then raise exception 'slot_taken'; end if;
    booking_id := b.id; starts_at := v_new_start; ends_at := v_new_end;
    return next;
  end loop;

  insert into notification_jobs(tenant_id,kind,booking_id,dedupe_key,payload)
  values(tn.id,'booking_rescheduled',first_booking.id,
    'rescheduled:' || first_booking.id::text || ':' || p_start::text,
    jsonb_build_object('old_start', first_booking.starts_at, 'new_start', p_start,
      'token', p_token, 'service_id', first_booking.service_id, 'slug', tn.slug))
  on conflict (dedupe_key) do update
    set payload = excluded.payload, status = 'pending', attempts = 0,
        run_after = now(), lease_until = null, last_error = null;
end
$$;
revoke all on function public.reschedule_booking(text,timestamptz) from public,anon,authenticated;
grant execute on function public.reschedule_booking(text,timestamptz) to service_role;

notify pgrst, 'reload schema';
