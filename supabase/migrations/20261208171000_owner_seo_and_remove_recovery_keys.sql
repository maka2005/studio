-- Keep studio fields, schedule and SEO in the same transaction.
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
  seo jsonb;
begin
  t := public.owner_tenant_owner(p_slug);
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
    if jsonb_typeof(p_config->'gallery') <> 'array' or jsonb_array_length(p_config->'gallery') > 12
       or exists (select 1 from jsonb_array_elements(p_config->'gallery') g where coalesce(g->>'image', '') !~ '^(https://|images/|/(?!/))')
    then raise exception 'bad_config'; end if;
  end if;
  if p_config ? 'seo' then
    seo := p_config->'seo';
    if jsonb_typeof(seo) <> 'object'
       or char_length(coalesce(seo->>'title','')) > 100
       or char_length(coalesce(seo->>'description','')) > 300
       or char_length(coalesce(seo->>'social_image','')) > 2048
       or (coalesce(seo->>'social_image','') <> '' and coalesce(seo->>'social_image','') !~ '^(https://|/(?!/))')
    then raise exception 'bad_config'; end if;
  end if;
  update public.tenants set config = config || coalesce((
    select jsonb_object_agg(e.key, e.value) from jsonb_each(p_config) e
    where e.key in ('phone','address','description','cards','hours','gallery','images','route_url','client_telegram_enabled','seo')
  ), '{}'::jsonb) where id = t;
  if p_config ? 'client_telegram_enabled' and p_config->'client_telegram_enabled' = 'false'::jsonb then
    delete from public.booking_telegram_links where tenant_id = t;
  end if;

  if p_schedule is null then p_schedule := '{}'::jsonb; end if;
  if jsonb_typeof(p_schedule) <> 'object' then raise exception 'bad_config'; end if;
  if p_schedule ? 'buffer_minutes' then
    b := (p_schedule->>'buffer_minutes')::int;
    if b is null or b < 0 or b > 240 then raise exception 'bad_config'; end if;
    update public.tenants set buffer_minutes = b where id = t;
  end if;
  if p_schedule ? 'cancel_hours' then
    ch := (p_schedule->>'cancel_hours')::int;
    if ch is null or ch < 0 or ch > 168 then raise exception 'bad_config'; end if;
  end if;
  if p_schedule ? 'reschedule_hours' then
    rh := (p_schedule->>'reschedule_hours')::int;
    if rh is null or rh < 0 or rh > 168 then raise exception 'bad_config'; end if;
  end if;
  if p_schedule ? 'client_reschedule_enabled' then allowed := (p_schedule->>'client_reschedule_enabled')::boolean; end if;
  update public.tenants set config = config
    || case when p_schedule ? 'buffer_minutes' then jsonb_build_object('buffer_minutes', b) else '{}'::jsonb end
    || case when p_schedule ? 'slot_minutes' then jsonb_build_object('slot_minutes', greatest(5, least(240, coalesce((p_schedule->>'slot_minutes')::int, 60)))) else '{}'::jsonb end
    || case when p_schedule ? 'cancel_hours' then jsonb_build_object('cancel_hours', ch) else '{}'::jsonb end
    || case when p_schedule ? 'reschedule_hours' then jsonb_build_object('reschedule_hours', rh) else '{}'::jsonb end
    || case when p_schedule ? 'client_reschedule_enabled' then jsonb_build_object('client_reschedule_enabled', allowed) else '{}'::jsonb end
    || case when p_schedule ? 'breaks' then jsonb_build_object('breaks', p_schedule->'breaks') else '{}'::jsonb end
  where id = t;
end;
$$;
revoke all on function public.owner_update_settings(text, jsonb, jsonb) from public, anon;
grant execute on function public.owner_update_settings(text, jsonb, jsonb) to authenticated;

-- The product now uses email-based password recovery exclusively.
drop function if exists public.store_account_recovery_key(uuid, text);
drop function if exists public.consume_account_recovery_key(uuid, text);
drop table if exists public.account_recovery_keys;

-- Public tenant config remains allowlisted; metadata renderers get only live, non-demo studios.
create or replace function public.public_tenant_config(p_slug text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select (select coalesce(pg_catalog.jsonb_object_agg(e.key, e.value), '{}'::jsonb)
          from pg_catalog.jsonb_each(t.config) as e(key, value)
          where e.key = any (array[
            'slug','name','short_name','business_type','accent','timezone','currency','route_url',
            'client_profile','client_telegram_enabled','legal','phone','address','description','demo',
            'images','gallery','cards','resources','buffer_minutes','slot_minutes','cancel_hours',
            'reschedule_hours','client_reschedule_enabled','breaks','hours','services','seo'
          ]::text[])) || pg_catalog.jsonb_build_object('slug',t.slug,'timezone',t.timezone,'buffer_minutes',t.buffer_minutes)
  from public.tenants t where t.slug = p_slug
$$;
revoke all on function public.public_tenant_config(text) from public, anon, authenticated;
grant execute on function public.public_tenant_config(text) to service_role;

create or replace function public.public_tenant_meta_config(p_slug text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public.public_tenant_config(t.slug)
  from public.tenants t
  where t.slug = p_slug and t.status = 'live' and coalesce(t.config->>'demo','false') <> 'true'
$$;
revoke all on function public.public_tenant_meta_config(text) from public, anon, authenticated;
grant execute on function public.public_tenant_meta_config(text) to service_role;

create or replace function public.public_tenant_sitemap()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug',t.slug,'created_at',t.created_at) order by t.created_at desc), '[]'::jsonb)
  from public.tenants t
  where t.status = 'live' and coalesce(t.config->>'demo','false') <> 'true'
$$;
revoke all on function public.public_tenant_sitemap() from public, anon, authenticated;
grant execute on function public.public_tenant_sitemap() to service_role;
