-- Validate owner-authored JSON at the database boundary. Keep the legacy
-- single-purpose RPCs aligned with the atomic settings RPC.

create or replace function public.owner_valid_hours(p_hours jsonb)
returns boolean
language plpgsql immutable
set search_path = pg_catalog
as $$
declare
  item record;
  v_open text;
  v_close text;
begin
  if p_hours is null or jsonb_typeof(p_hours) <> 'object' then return false; end if;
  for item in select key, value from jsonb_each(p_hours)
  loop
    if item.key not in ('mon','tue','wed','thu','fri','sat','sun') then return false; end if;
    if jsonb_typeof(item.value) = 'null' then continue; end if;
    if jsonb_typeof(item.value) <> 'array' then return false; end if;
    if jsonb_array_length(item.value) <> 2 then return false; end if;
    if jsonb_typeof(item.value->0) <> 'string' or jsonb_typeof(item.value->1) <> 'string' then return false; end if;
    v_open := item.value->>0;
    v_close := item.value->>1;
    if v_open !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or v_close !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or v_open >= v_close then return false; end if;
  end loop;
  return true;
end
$$;

create or replace function public.owner_valid_breaks(p_breaks jsonb, p_hours jsonb)
returns boolean
language plpgsql immutable
set search_path = pg_catalog
as $$
declare
  day_item record;
  break_item jsonb;
  v_start text;
  v_end text;
  v_hours jsonb;
begin
  if p_breaks is null or jsonb_typeof(p_breaks) <> 'object' then return false; end if;
  if not public.owner_valid_hours(p_hours) then return false; end if;
  for day_item in select key, value from jsonb_each(p_breaks)
  loop
    if day_item.key not in ('mon','tue','wed','thu','fri','sat','sun') then return false; end if;
    if jsonb_typeof(day_item.value) = 'null' then continue; end if;
    if jsonb_typeof(day_item.value) <> 'array' then return false; end if;
    v_hours := p_hours->day_item.key;
    for break_item in select value from jsonb_array_elements(day_item.value)
    loop
      if jsonb_typeof(break_item) <> 'array' then return false; end if;
      if jsonb_array_length(break_item) <> 2
         or jsonb_typeof(break_item->0) <> 'string' or jsonb_typeof(break_item->1) <> 'string' then
        return false;
      end if;
      v_start := break_item->>0;
      v_end := break_item->>1;
      if v_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
         or v_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
         or v_start >= v_end then return false; end if;
      if jsonb_typeof(v_hours) = 'array'
         and (v_start < (v_hours->>0) or v_end > (v_hours->>1)) then return false; end if;
    end loop;
  end loop;
  return true;
end
$$;

create or replace function public.owner_valid_cards(p_cards jsonb)
returns boolean
language plpgsql immutable
set search_path = pg_catalog
as $$
declare
  card_item record;
begin
  if p_cards is null or jsonb_typeof(p_cards) <> 'object' then return false; end if;
  for card_item in select key, value from jsonb_each(p_cards)
  loop
    if card_item.key not in ('booking','catalog','install')
       or jsonb_typeof(card_item.value) <> 'object'
       or jsonb_typeof(card_item.value->'title') <> 'string'
       or jsonb_typeof(card_item.value->'text') <> 'string'
       or char_length(card_item.value->>'title') > 200
       or char_length(card_item.value->>'text') > 2000 then
      return false;
    end if;
  end loop;
  return true;
end
$$;

create or replace function public.owner_valid_int_field(p_object jsonb, p_key text, p_min int, p_max int)
returns boolean
language plpgsql immutable
set search_path = pg_catalog
as $$
declare v_text text;
begin
  if not (p_object ? p_key) then return true; end if;
  if jsonb_typeof(p_object->p_key) <> 'number' then return false; end if;
  v_text := p_object->>p_key;
  if v_text !~ '^(0|[1-9][0-9]*)$' then return false; end if;
  return v_text::numeric between p_min and p_max;
end
$$;

create or replace function public.owner_validate_config_patch(p_patch jsonb)
returns void
language plpgsql immutable
set search_path = pg_catalog
as $$
declare
  item record;
  v_seo jsonb;
  v_images jsonb;
  v_gallery jsonb;
  v_image text;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'bad_config'; end if;

  if p_patch ? 'phone' then
    if jsonb_typeof(p_patch->'phone') <> 'string'
       or char_length(btrim(p_patch->>'phone')) not between 10 and 24
       or p_patch->>'phone' !~ '^[+]?[0-9[:space:]()-]+$'
       or char_length(regexp_replace(p_patch->>'phone', '[^0-9]', '', 'g')) not between 10 and 15 then
      raise exception 'bad_config';
    end if;
  end if;
  if p_patch ? 'address' then
    if jsonb_typeof(p_patch->'address') <> 'string'
       or char_length(btrim(p_patch->>'address')) not between 1 and 200 then raise exception 'bad_config'; end if;
  end if;
  if p_patch ? 'description' then
    if jsonb_typeof(p_patch->'description') <> 'string'
       or char_length(p_patch->>'description') > 2000 then raise exception 'bad_config'; end if;
  end if;
  if p_patch ? 'client_telegram_enabled'
     and jsonb_typeof(p_patch->'client_telegram_enabled') <> 'boolean' then raise exception 'bad_config'; end if;
  if p_patch ? 'route_url' then
    if jsonb_typeof(p_patch->'route_url') <> 'string' then raise exception 'bad_config'; end if;
    if p_patch->>'route_url' <> ''
       and (char_length(p_patch->>'route_url') > 2048 or p_patch->>'route_url' !~ '^https://') then
      raise exception 'bad_url';
    end if;
  end if;
  if p_patch ? 'hours' and not public.owner_valid_hours(p_patch->'hours') then raise exception 'bad_config'; end if;
  if p_patch ? 'cards' and not public.owner_valid_cards(p_patch->'cards') then raise exception 'bad_config'; end if;

  if p_patch ? 'images' then
    v_images := p_patch->'images';
    if jsonb_typeof(v_images) <> 'object' then raise exception 'bad_config'; end if;
    for item in select key, value from jsonb_each(v_images)
    loop
      if item.key not in ('logo','hero') or jsonb_typeof(item.value) <> 'string' then raise exception 'bad_config'; end if;
      v_image := item.value#>>'{}';
      if v_image !~ '^(https://|images/|/(?!/))' or char_length(v_image) > 2048 then raise exception 'bad_config'; end if;
    end loop;
    if not (v_images ? 'logo') or not (v_images ? 'hero') then raise exception 'bad_config'; end if;
  end if;
  if p_patch ? 'gallery' then
    v_gallery := p_patch->'gallery';
    if jsonb_typeof(v_gallery) <> 'array' then raise exception 'bad_config'; end if;
    if jsonb_array_length(v_gallery) > 12 then raise exception 'bad_config'; end if;
    for item in select value from jsonb_array_elements(v_gallery)
    loop
      if jsonb_typeof(item.value) <> 'object'
         or jsonb_typeof(item.value->'image') <> 'string'
         or (item.value ? 'caption' and jsonb_typeof(item.value->'caption') <> 'string') then
        raise exception 'bad_config';
      end if;
      v_image := item.value->>'image';
      if v_image !~ '^(https://|images/|/(?!/))' or char_length(v_image) > 2048
         or char_length(coalesce(item.value->>'caption','')) > 200 then raise exception 'bad_config'; end if;
    end loop;
  end if;
  if p_patch ? 'seo' then
    v_seo := p_patch->'seo';
    if jsonb_typeof(v_seo) <> 'object' then raise exception 'bad_config'; end if;
    for item in select key, value from jsonb_each(v_seo)
    loop
      if item.key not in ('title','description','social_image') or jsonb_typeof(item.value) <> 'string' then raise exception 'bad_config'; end if;
    end loop;
    if char_length(coalesce(v_seo->>'title','')) > 100
       or char_length(coalesce(v_seo->>'description','')) > 300
       or char_length(coalesce(v_seo->>'social_image','')) > 2048
       or (coalesce(v_seo->>'social_image','') <> '' and coalesce(v_seo->>'social_image','') !~ '^(https://|/(?!/))') then
      raise exception 'bad_config';
    end if;
  end if;
end
$$;

create or replace function public.owner_validate_schedule_patch(p_patch jsonb, p_hours jsonb)
returns void
language plpgsql immutable
set search_path = pg_catalog
as $$
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'bad_config'; end if;
  if not public.owner_valid_int_field(p_patch, 'buffer_minutes', 0, 240)
     or not public.owner_valid_int_field(p_patch, 'slot_minutes', 5, 240)
     or not public.owner_valid_int_field(p_patch, 'cancel_hours', 0, 168)
     or not public.owner_valid_int_field(p_patch, 'reschedule_hours', 0, 168) then
    raise exception 'bad_config';
  end if;
  if p_patch ? 'client_reschedule_enabled'
     and jsonb_typeof(p_patch->'client_reschedule_enabled') <> 'boolean' then raise exception 'bad_config'; end if;
  if p_patch ? 'breaks' and not public.owner_valid_breaks(p_patch->'breaks', p_hours) then raise exception 'bad_config'; end if;
end
$$;

revoke all on function public.owner_valid_hours(jsonb), public.owner_valid_breaks(jsonb,jsonb),
  public.owner_valid_cards(jsonb), public.owner_valid_int_field(jsonb,text,int,int),
  public.owner_validate_config_patch(jsonb), public.owner_validate_schedule_patch(jsonb,jsonb)
  from public, anon, authenticated;

create or replace function public.owner_update_settings(
  p_slug text,
  p_config jsonb default '{}'::jsonb,
  p_schedule jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_tenant uuid;
  v_current jsonb;
  v_hours jsonb;
  v_breaks jsonb;
  v_buffer int;
  v_cancel int;
  v_reschedule int;
  v_enabled boolean;
begin
  v_tenant := public.owner_tenant_owner(p_slug);
  if p_config is null then p_config := '{}'::jsonb; end if;
  if p_schedule is null then p_schedule := '{}'::jsonb; end if;
  perform public.owner_validate_config_patch(p_config);
  select config into v_current from public.tenants where id = v_tenant;
  v_hours := case when p_config ? 'hours' then p_config->'hours' else coalesce(v_current->'hours','{}'::jsonb) end;
  v_breaks := case when p_schedule ? 'breaks' then p_schedule->'breaks' else coalesce(v_current->'breaks','{}'::jsonb) end;
  if not public.owner_valid_hours(v_hours) or not public.owner_valid_breaks(v_breaks, v_hours) then raise exception 'bad_config'; end if;
  perform public.owner_validate_schedule_patch(p_schedule, v_hours);

  update public.tenants
  set config = config || coalesce((
    select jsonb_object_agg(e.key, e.value) from jsonb_each(p_config) e
    where e.key in ('phone','address','description','cards','hours','gallery','images','route_url','client_telegram_enabled','seo')
  ), '{}'::jsonb)
  where id = v_tenant;
  if p_config ? 'client_telegram_enabled' and p_config->'client_telegram_enabled' = 'false'::jsonb then
    delete from public.booking_telegram_links where tenant_id = v_tenant;
  end if;

  if p_schedule ? 'buffer_minutes' then
    v_buffer := (p_schedule->>'buffer_minutes')::int;
    update public.tenants set buffer_minutes = v_buffer where id = v_tenant;
  end if;
  if p_schedule ? 'cancel_hours' then v_cancel := (p_schedule->>'cancel_hours')::int; end if;
  if p_schedule ? 'reschedule_hours' then v_reschedule := (p_schedule->>'reschedule_hours')::int; end if;
  if p_schedule ? 'client_reschedule_enabled' then v_enabled := (p_schedule->>'client_reschedule_enabled')::boolean; end if;
  update public.tenants
  set config = config
    || case when p_schedule ? 'buffer_minutes' then jsonb_build_object('buffer_minutes', v_buffer) else '{}'::jsonb end
    || case when p_schedule ? 'slot_minutes' then jsonb_build_object('slot_minutes', (p_schedule->>'slot_minutes')::int) else '{}'::jsonb end
    || case when p_schedule ? 'cancel_hours' then jsonb_build_object('cancel_hours', v_cancel) else '{}'::jsonb end
    || case when p_schedule ? 'reschedule_hours' then jsonb_build_object('reschedule_hours', v_reschedule) else '{}'::jsonb end
    || case when p_schedule ? 'client_reschedule_enabled' then jsonb_build_object('client_reschedule_enabled', v_enabled) else '{}'::jsonb end
    || case when p_schedule ? 'breaks' then jsonb_build_object('breaks', v_breaks) else '{}'::jsonb end
  where id = v_tenant;
end
$$;
revoke all on function public.owner_update_settings(text,jsonb,jsonb) from public, anon;
grant execute on function public.owner_update_settings(text,jsonb,jsonb) to authenticated;

create or replace function public.owner_update_schedule_settings(p_slug text, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_tenant uuid;
  v_hours jsonb;
  v_buffer int;
  v_cancel int;
  v_reschedule int;
  v_enabled boolean;
begin
  v_tenant := public.owner_tenant(p_slug);
  if p_patch is null then p_patch := '{}'::jsonb; end if;
  select coalesce(config->'hours','{}'::jsonb) into v_hours from public.tenants where id = v_tenant;
  perform public.owner_validate_schedule_patch(p_patch, v_hours);
  if p_patch ? 'buffer_minutes' then
    v_buffer := (p_patch->>'buffer_minutes')::int;
    update public.tenants set buffer_minutes = v_buffer where id = v_tenant;
  end if;
  if p_patch ? 'cancel_hours' then v_cancel := (p_patch->>'cancel_hours')::int; end if;
  if p_patch ? 'reschedule_hours' then v_reschedule := (p_patch->>'reschedule_hours')::int; end if;
  if p_patch ? 'client_reschedule_enabled' then v_enabled := (p_patch->>'client_reschedule_enabled')::boolean; end if;
  update public.tenants
  set config = config
    || case when p_patch ? 'buffer_minutes' then jsonb_build_object('buffer_minutes', v_buffer) else '{}'::jsonb end
    || case when p_patch ? 'slot_minutes' then jsonb_build_object('slot_minutes', (p_patch->>'slot_minutes')::int) else '{}'::jsonb end
    || case when p_patch ? 'cancel_hours' then jsonb_build_object('cancel_hours', v_cancel) else '{}'::jsonb end
    || case when p_patch ? 'reschedule_hours' then jsonb_build_object('reschedule_hours', v_reschedule) else '{}'::jsonb end
    || case when p_patch ? 'client_reschedule_enabled' then jsonb_build_object('client_reschedule_enabled', v_enabled) else '{}'::jsonb end
    || case when p_patch ? 'breaks' then jsonb_build_object('breaks', p_patch->'breaks') else '{}'::jsonb end
  where id = v_tenant;
end
$$;
revoke all on function public.owner_update_schedule_settings(text,jsonb) from public, anon;
grant execute on function public.owner_update_schedule_settings(text,jsonb) to authenticated;

create or replace function public.owner_update_config(p_slug text, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_tenant uuid;
  v_current jsonb;
  v_hours jsonb;
  v_breaks jsonb;
begin
  v_tenant := public.owner_tenant_owner(p_slug);
  perform public.owner_validate_config_patch(p_patch);
  if p_patch ? 'hours' then
    select config into v_current from public.tenants where id = v_tenant;
    v_hours := p_patch->'hours';
    v_breaks := coalesce(v_current->'breaks', '{}'::jsonb);
    if not public.owner_valid_breaks(v_breaks, v_hours) then raise exception 'bad_config'; end if;
  end if;
  update public.tenants
  set config = config || coalesce((
    select jsonb_object_agg(e.key, e.value) from jsonb_each(p_patch) e
    where e.key in ('phone','address','description','cards','hours','gallery','images','route_url','client_telegram_enabled','seo')
  ), '{}'::jsonb)
  where id = v_tenant;
  if p_patch ? 'client_telegram_enabled' and p_patch->'client_telegram_enabled' = 'false'::jsonb then
    delete from public.booking_telegram_links where tenant_id = v_tenant;
  end if;
end
$$;
revoke all on function public.owner_update_config(text,jsonb) from public, anon;
grant execute on function public.owner_update_config(text,jsonb) to authenticated;

notify pgrst, 'reload schema';
