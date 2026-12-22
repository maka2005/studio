-- Atomic platform settings update used by the platform admin UI.
create or replace function public.platform_set_settings(p_actor uuid, p_settings jsonb)
returns void language plpgsql security definer
set search_path = pg_catalog, public, auth, extensions
as $$
declare trial_days int; grace_days int; billing_enabled boolean;
begin
  perform public.platform_assert(p_actor);
  if jsonb_typeof(p_settings) is distinct from 'object'
     or jsonb_typeof(p_settings->'trial_days') is distinct from 'number'
     or jsonb_typeof(p_settings->'grace_days') is distinct from 'number'
     or jsonb_typeof(p_settings->'billing_enabled') is distinct from 'boolean' then
    raise exception 'bad_value';
  end if;
  trial_days := (p_settings->>'trial_days')::int;
  grace_days := (p_settings->>'grace_days')::int;
  billing_enabled := (p_settings->>'billing_enabled')::boolean;
  if trial_days not between 1 and 60 or grace_days not between 0 and 30 then raise exception 'bad_value'; end if;
  insert into public.platform_settings(key,value,updated_at) values
    ('trial_days',to_jsonb(trial_days),now()), ('grace_days',to_jsonb(grace_days),now()),
    ('billing_enabled',to_jsonb(billing_enabled),now())
  on conflict(key) do update set value=excluded.value,updated_at=excluded.updated_at;
  perform public.platform_log(p_actor,'settings.update',null,
    jsonb_build_object('trial_days',trial_days,'grace_days',grace_days,'billing_enabled',billing_enabled));
end $$;
revoke all on function public.platform_set_settings(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.platform_set_settings(uuid,jsonb) to service_role;

-- Remove all refresh sessions following a team member password reset.
create or replace function public.owner_team_revoke_sessions(p_user uuid)
returns integer language plpgsql security definer
set search_path = pg_catalog, public, auth
as $$
declare removed integer;
begin
  if p_user is null then raise exception 'bad_user'; end if;
  delete from auth.sessions where user_id=p_user;
  get diagnostics removed = row_count;
  return removed;
end $$;
revoke all on function public.owner_team_revoke_sessions(uuid) from public,anon,authenticated;
grant execute on function public.owner_team_revoke_sessions(uuid) to service_role;

-- Recheck capacity when an inactive service is reactivated after a plan downgrade.
create or replace function public.owner_upsert_service(
  p_slug text,p_id uuid,p_name text,p_price_cents integer,p_duration integer,p_active boolean,p_category text
) returns uuid language plpgsql security definer set search_path=public as $$
declare t uuid; v uuid; c text:=coalesce(nullif(btrim(p_category),''),'Другое'); was_active boolean;
begin
  t:=public.owner_tenant(p_slug);
  if p_name is null or length(trim(p_name))=0 or p_price_cents is null or p_price_cents<0 or p_duration is null
    or p_duration<=0 or p_active is null or char_length(c)>60 then raise exception 'bad_service'; end if;
  if p_id is null then
    if p_active then perform public.assert_tenant_plan_capacity(t,'services'); end if;
    insert into public.services(tenant_id,name,category,price_cents,duration_minutes,active)
    values(t,trim(p_name),c,p_price_cents,p_duration,p_active) returning id into v;
  else
    select active into was_active from public.services where id=p_id and tenant_id=t for update;
    if not found then raise exception 'forbidden'; end if;
    if p_active and not was_active then perform public.assert_tenant_plan_capacity(t,'services'); end if;
    update public.services set name=trim(p_name),category=c,price_cents=p_price_cents,duration_minutes=p_duration,active=p_active
    where id=p_id and tenant_id=t returning id into v;
  end if;
  return v;
end $$;
revoke all on function public.owner_upsert_service(text,uuid,text,integer,integer,boolean,text) from public,anon;
grant execute on function public.owner_upsert_service(text,uuid,text,integer,integer,boolean,text) to authenticated;

-- A non-consuming check lets owner login count only failed password attempts.
create or replace function public.public_rate_allowed(p_scope text,p_key text,p_limit integer,p_window integer)
returns boolean language plpgsql security definer set search_path=public as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window) * p_window);
begin
  if p_scope <> 'admin_login' or p_key is null or length(p_key)<4 or p_limit not between 1 and 1000 or p_window not between 1 and 86400 then return false; end if;
  return not exists(select 1 from public.rate_counters where key='public:'||p_scope||':'||md5(p_key) and window_start=w and n>=p_limit);
end $$;
revoke all on function public.public_rate_allowed(text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.public_rate_allowed(text,text,integer,integer) to service_role;
