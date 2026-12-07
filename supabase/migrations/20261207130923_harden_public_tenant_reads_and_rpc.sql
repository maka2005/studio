-- Public tenant reads previously exposed every tenant column (and the full
-- arbitrary JSON config) through PostgREST. Keep only columns used by the
-- public service catalog and authenticated media editor.
revoke select on table public.tenants from anon, authenticated;
grant select (id, slug) on table public.tenants to anon;
grant select (id, slug) on table public.tenants to authenticated;

revoke select on table public.services from anon, authenticated;
grant select (id, tenant_id, name, category, price_cents, duration_minutes, active)
  on table public.services to anon, authenticated;

-- Return only config keys supported by the public Business schema. This
-- prevents future/internal config keys from becoming public by accident.
create or replace function public.public_tenant_config(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select (select coalesce(pg_catalog.jsonb_object_agg(e.key, e.value), '{}'::jsonb)
          from pg_catalog.jsonb_each(t.config) as e(key, value)
          where e.key = any (array[
    'slug', 'name', 'short_name', 'business_type', 'accent', 'timezone', 'currency',
    'route_url', 'client_profile', 'client_telegram_enabled', 'legal', 'phone',
    'address', 'description', 'demo', 'images', 'gallery', 'cards', 'resources',
    'buffer_minutes', 'slot_minutes', 'cancel_hours', 'reschedule_hours',
    'client_reschedule_enabled', 'breaks', 'hours', 'services'
  ]::text[])) || pg_catalog.jsonb_build_object(
    'slug', t.slug,
    'timezone', t.timezone,
    'buffer_minutes', t.buffer_minutes
  )
  from public.tenants as t
  where t.slug = p_slug
$$;
revoke all on function public.public_tenant_config(text) from public, anon, authenticated;
grant execute on function public.public_tenant_config(text) to service_role;

-- These SECURITY DEFINER RPCs are called by the rate-limited public-api Edge
-- Function using service_role. Direct PostgREST execution bypassed its limits.
revoke all on function public.get_slots(text, uuid, date) from public, anon, authenticated;
revoke all on function public.get_booking(text) from public, anon, authenticated;
revoke all on function public.published_reviews(text) from public, anon, authenticated;
revoke all on function public.tenant_booking_open(text) from public, anon, authenticated;
grant execute on function public.get_slots(text, uuid, date) to service_role;
grant execute on function public.get_booking(text) to service_role;
grant execute on function public.published_reviews(text) to service_role;
grant execute on function public.tenant_booking_open(text) to service_role;

-- Trigger return functions are invoked by their trigger binding, not directly
-- over PostgREST. Remove their unnecessary RPC execute grants.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as signature
    from pg_catalog.pg_proc as p
    join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and p.prorettype = 'pg_catalog.trigger'::pg_catalog.regtype
  loop
    execute pg_catalog.format(
      'revoke execute on function %s from public, anon, authenticated, service_role',
      f.signature
    );
  end loop;
end;
$$;

-- Avoid mutable default search_path resolution in the non-definer helper.
alter function public.subscription_phase(text, timestamptz, timestamptz, timestamptz)
  set search_path = '';

notify pgrst, 'reload schema';
