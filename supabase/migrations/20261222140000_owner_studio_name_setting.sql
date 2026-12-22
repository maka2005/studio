create or replace function public.owner_validate_studio_name(p_patch jsonb)
returns void language plpgsql immutable set search_path=pg_catalog as $$
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'bad_config'; end if;
  if p_patch ? 'name' and (jsonb_typeof(p_patch->'name') <> 'string'
      or char_length(btrim(p_patch->>'name')) not between 2 and 100) then raise exception 'bad_config'; end if;
  if p_patch ? 'short_name' and (jsonb_typeof(p_patch->'short_name') <> 'string'
      or char_length(btrim(p_patch->>'short_name')) not between 2 and 100) then raise exception 'bad_config'; end if;
end $$;
revoke all on function public.owner_validate_studio_name(jsonb) from public,anon,authenticated;

create or replace function public.owner_update_settings(
  p_slug text,p_config jsonb default '{}'::jsonb,p_schedule jsonb default '{}'::jsonb
) returns void language plpgsql security definer set search_path=public,extensions as $$
declare
  v_tenant uuid; v_current jsonb; v_hours jsonb; v_breaks jsonb;
  v_buffer int; v_cancel int; v_reschedule int; v_enabled boolean;
begin
  v_tenant:=public.owner_tenant_owner(p_slug);
  if p_config is null then p_config:='{}'::jsonb; end if;
  if p_schedule is null then p_schedule:='{}'::jsonb; end if;
  perform public.owner_validate_config_patch(p_config);
  perform public.owner_validate_studio_name(p_config);
  select config into v_current from public.tenants where id=v_tenant;
  v_hours:=case when p_config ? 'hours' then p_config->'hours' else coalesce(v_current->'hours','{}'::jsonb) end;
  v_breaks:=case when p_schedule ? 'breaks' then p_schedule->'breaks' else coalesce(v_current->'breaks','{}'::jsonb) end;
  if not public.owner_valid_hours(v_hours) or not public.owner_valid_breaks(v_breaks,v_hours) then raise exception 'bad_config'; end if;
  perform public.owner_validate_schedule_patch(p_schedule,v_hours);
  update public.tenants set config=config||coalesce((
    select jsonb_object_agg(e.key,e.value) from jsonb_each(p_config) e
    where e.key in ('name','short_name','phone','address','description','cards','hours','gallery','images','route_url','client_telegram_enabled','seo')
  ),'{}'::jsonb) where id=v_tenant;
  if p_config ? 'client_telegram_enabled' and p_config->'client_telegram_enabled'='false'::jsonb then
    delete from public.booking_telegram_links where tenant_id=v_tenant;
  end if;
  if p_schedule ? 'buffer_minutes' then
    v_buffer:=(p_schedule->>'buffer_minutes')::int;
    update public.tenants set buffer_minutes=v_buffer where id=v_tenant;
  end if;
  if p_schedule ? 'cancel_hours' then v_cancel:=(p_schedule->>'cancel_hours')::int; end if;
  if p_schedule ? 'reschedule_hours' then v_reschedule:=(p_schedule->>'reschedule_hours')::int; end if;
  if p_schedule ? 'client_reschedule_enabled' then v_enabled:=(p_schedule->>'client_reschedule_enabled')::boolean; end if;
  update public.tenants set config=config
    ||case when p_schedule ? 'buffer_minutes' then jsonb_build_object('buffer_minutes',v_buffer) else '{}'::jsonb end
    ||case when p_schedule ? 'slot_minutes' then jsonb_build_object('slot_minutes',(p_schedule->>'slot_minutes')::int) else '{}'::jsonb end
    ||case when p_schedule ? 'cancel_hours' then jsonb_build_object('cancel_hours',v_cancel) else '{}'::jsonb end
    ||case when p_schedule ? 'reschedule_hours' then jsonb_build_object('reschedule_hours',v_reschedule) else '{}'::jsonb end
    ||case when p_schedule ? 'client_reschedule_enabled' then jsonb_build_object('client_reschedule_enabled',v_enabled) else '{}'::jsonb end
    ||case when p_schedule ? 'breaks' then jsonb_build_object('breaks',v_breaks) else '{}'::jsonb end
  where id=v_tenant;
end $$;
revoke all on function public.owner_update_settings(text,jsonb,jsonb) from public,anon;
grant execute on function public.owner_update_settings(text,jsonb,jsonb) to authenticated;

create or replace function public.owner_update_config(p_slug text,p_patch jsonb)
returns void language plpgsql security definer set search_path=public,extensions as $$
declare v_tenant uuid; v_current jsonb; v_hours jsonb; v_breaks jsonb;
begin
  v_tenant:=public.owner_tenant_owner(p_slug);
  perform public.owner_validate_config_patch(p_patch);
  perform public.owner_validate_studio_name(p_patch);
  if p_patch ? 'hours' then
    select config into v_current from public.tenants where id=v_tenant;
    v_hours:=p_patch->'hours'; v_breaks:=coalesce(v_current->'breaks','{}'::jsonb);
    if not public.owner_valid_breaks(v_breaks,v_hours) then raise exception 'bad_config'; end if;
  end if;
  update public.tenants set config=config||coalesce((
    select jsonb_object_agg(e.key,e.value) from jsonb_each(p_patch) e
    where e.key in ('name','short_name','phone','address','description','cards','hours','gallery','images','route_url','client_telegram_enabled','seo')
  ),'{}'::jsonb) where id=v_tenant;
  if p_patch ? 'client_telegram_enabled' and p_patch->'client_telegram_enabled'='false'::jsonb then
    delete from public.booking_telegram_links where tenant_id=v_tenant;
  end if;
end $$;
revoke all on function public.owner_update_config(text,jsonb) from public,anon;
grant execute on function public.owner_update_config(text,jsonb) to authenticated;

notify pgrst,'reload schema';
