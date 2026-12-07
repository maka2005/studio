-- Atomic owner settings save: config patch + schedule settings patch in one transaction.
-- Prevents partial saves when one of the two old RPC calls fails.

create or replace function public.owner_update_settings(
  p_slug text,
  p_config jsonb default '{}'::jsonb,
  p_schedule jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t uuid;
  r text;
  b int;
  ch int;
  rh int;
  allowed boolean;
begin
  t := public.owner_tenant_owner(p_slug);

  -- config patch (same rules as owner_update_config)
  if p_config is null then p_config := '{}'::jsonb; end if;
  if jsonb_typeof(p_config) <> 'object' then raise exception 'bad_config'; end if;

  r := p_config->>'route_url';
  if r is not null and r <> '' and r !~ '^https://' then raise exception 'bad_url'; end if;
  if p_config ? 'images' then
    if jsonb_typeof(p_config->'images') <> 'object'
       or coalesce(p_config->'images'->>'logo', '') !~ '^(https://|images/|/(?!/))'
       or coalesce(p_config->'images'->>'hero', '') !~ '^(https://|images/|/(?!/))'
    then raise exception 'bad_config'; end if;
  end if;
  if p_config ? 'gallery' then
    if jsonb_typeof(p_config->'gallery') <> 'array'
       or jsonb_array_length(p_config->'gallery') > 12
       or exists (
         select 1 from jsonb_array_elements(p_config->'gallery') g
         where coalesce(g->>'image', '') !~ '^(https://|images/|/(?!/))'
       )
    then raise exception 'bad_config'; end if;
  end if;

  update public.tenants
     set config = config || coalesce((
       select jsonb_object_agg(e.key, e.value) from jsonb_each(p_config) e
       where e.key in ('phone','address','description','cards','hours','gallery','images','route_url','client_telegram_enabled')
     ), '{}'::jsonb)
   where id = t;

  if p_config ? 'client_telegram_enabled' and p_config->'client_telegram_enabled' = 'false'::jsonb then
    delete from public.booking_telegram_links where tenant_id = t;
  end if;

  -- schedule patch (same rules as owner_update_schedule_settings)
  if p_schedule is null then p_schedule := '{}'::jsonb; end if;
  if jsonb_typeof(p_schedule) <> 'object' then raise exception 'bad_config'; end if;

  if p_schedule ? 'buffer_minutes' then
    b := (p_schedule->>'buffer_minutes')::int;
    if b is null or b < 0 or b > 240 then raise exception 'bad_config'; end if;
    update tenants set buffer_minutes = b where id = t;
  end if;
  if p_schedule ? 'cancel_hours' then
    ch := (p_schedule->>'cancel_hours')::int;
    if ch is null or ch < 0 or ch > 168 then raise exception 'bad_config'; end if;
  end if;
  if p_schedule ? 'reschedule_hours' then
    rh := (p_schedule->>'reschedule_hours')::int;
    if rh is null or rh < 0 or rh > 168 then raise exception 'bad_config'; end if;
  end if;
  if p_schedule ? 'client_reschedule_enabled' then
    allowed := (p_schedule->>'client_reschedule_enabled')::boolean;
  end if;

  update tenants
  set config = config
    || case when p_schedule ? 'buffer_minutes' then jsonb_build_object('buffer_minutes', b) else '{}'::jsonb end
    || case when p_schedule ? 'slot_minutes' then jsonb_build_object('slot_minutes', greatest(5, least(240, coalesce((p_schedule->>'slot_minutes')::int, 60)))) else '{}'::jsonb end
    || case when p_schedule ? 'cancel_hours' then jsonb_build_object('cancel_hours', ch) else '{}'::jsonb end
    || case when p_schedule ? 'reschedule_hours' then jsonb_build_object('reschedule_hours', rh) else '{}'::jsonb end
    || case when p_schedule ? 'client_reschedule_enabled' then jsonb_build_object('client_reschedule_enabled', allowed) else '{}'::jsonb end
    || case when p_schedule ? 'breaks' then jsonb_build_object('breaks', p_schedule->'breaks') else '{}'::jsonb end
  where id = t;
end $$;

revoke all on function public.owner_update_settings(text, jsonb, jsonb) from public, anon;
grant execute on function public.owner_update_settings(text, jsonb, jsonb) to authenticated;
