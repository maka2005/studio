-- Exact-time availability must reject services that do not fit in the
-- effective opening window. The old guard checked only the start time for
-- services longer than the window, which exposed slots the booking RPC later
-- rejected as invalid_slot.
create or replace function public.public_is_slot_free(
  p_slug text,
  p_service uuid,
  p_start timestamptz
)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, extensions, auth, pg_temp
as $$
declare
  t public.tenants;
  s public.services;
  p_day date;
  h jsonb;
  day_start timestamptz;
  day_end timestamptz;
  svc_end timestamptz;
  occ_end timestamptz;
begin
  if p_start is null then return false; end if;

  select * into t from public.tenants where slug = p_slug;
  if not found then return false; end if;

  select * into s
  from public.services
  where id = p_service and tenant_id = t.id and active;
  if not found then return false; end if;

  p_day := (p_start at time zone t.timezone)::date;
  h := public.effective_day_hours(t.id, p_day);
  if h is null or jsonb_typeof(h) <> 'array' or jsonb_array_length(h) <> 2 then
    return false;
  end if;

  day_start := (p_day + (h->>0)::time)::timestamp at time zone t.timezone;
  day_end := (p_day + (h->>1)::time)::timestamp at time zone t.timezone;
  svc_end := p_start + make_interval(mins => s.duration_minutes);
  occ_end := svc_end + make_interval(mins => coalesce(t.buffer_minutes, 0));

  if p_start < day_start or svc_end > day_end or p_start <= now() then
    return false;
  end if;
  if public.slot_in_break(t.id, p_start, s.duration_minutes) then
    return false;
  end if;

  return exists (
    select 1
    from public.resources r
    where r.tenant_id = t.id
      and not exists (
        select 1
        from public.resource_occupancies x
        where x.resource_id = r.id
          and x.during && tstzrange(p_start, occ_end, '[)')
      )
  );
end;
$$;

revoke all on function public.public_is_slot_free(text, uuid, timestamptz)
  from public;
grant execute on function public.public_is_slot_free(text, uuid, timestamptz)
  to anon, authenticated, service_role;
