-- Only return starts whose entire service fits inside the effective opening hours.
create or replace function public.get_slots(p_slug text, p_service uuid, p_day date)
returns table(slot timestamptz, free boolean)
language plpgsql stable security definer
set search_path=pg_catalog,public,extensions,auth,pg_temp as $$
declare
  t public.tenants;
  s public.services;
  h jsonb;
  ts timestamptz;
  lim timestamptz;
  svc_end timestamptz;
  occ_end timestamptz;
  step integer;
begin
  select * into t from public.tenants where slug=p_slug;
  if not found then return; end if;
  select * into s from public.services where id=p_service and tenant_id=t.id and active;
  if not found then return; end if;
  h:=public.effective_day_hours(t.id,p_day);
  if h is null or jsonb_typeof(h)<>'array' or jsonb_array_length(h)<>2 then return; end if;
  step:=greatest(5,coalesce((t.config->>'slot_minutes')::int,60));
  ts:=(p_day+(h->>0)::time)::timestamp at time zone t.timezone;
  lim:=(p_day+(h->>1)::time)::timestamp at time zone t.timezone;
  if lim<=ts or s.duration_minutes<=0 then return; end if;
  while ts+make_interval(mins=>s.duration_minutes)<=lim loop
    svc_end:=ts+make_interval(mins=>s.duration_minutes);
    occ_end:=svc_end+make_interval(mins=>coalesce(t.buffer_minutes,0));
    slot:=ts;
    free:=ts>now() and not public.slot_in_break(t.id,ts,s.duration_minutes)
      and exists(select 1 from public.resources r where r.tenant_id=t.id and not exists(
        select 1 from public.resource_occupancies x where x.resource_id=r.id
          and x.during && tstzrange(ts,occ_end,'[)')));
    return next;
    ts:=ts+make_interval(mins=>step);
  end loop;
end $$;
revoke all on function public.get_slots(text,uuid,date) from public,anon,authenticated;
grant execute on function public.get_slots(text,uuid,date) to service_role;

-- A grid entry can exist with free=false (for example during a break).
create or replace function public.check_slot() returns trigger
language plpgsql set search_path=pg_catalog,public,extensions,auth,pg_temp as $$
declare t public.tenants; v_expected text;
begin
  select * into t from public.tenants where id=new.tenant_id;
  v_expected:=nullif(current_setting('booking.expected_start',true),'');
  if v_expected is not null and new.starts_at=v_expected::timestamptz then
    if not public.visit_start_in_hours(t,new.service_id,new.starts_at) then raise exception 'invalid_slot'; end if;
    return new;
  end if;
  if not exists(select 1 from public.get_slots(t.slug,new.service_id,
    (new.starts_at at time zone t.timezone)::date) g where g.slot=new.starts_at and g.free)
  then raise exception 'invalid_slot'; end if;
  return new;
end $$;

-- Track new uploads so abandoned drafts can be collected through the Storage API.
create table if not exists public.media_uploads (
  path text primary key,
  tenant_id uuid not null,
  created_at timestamptz not null default now()
);
alter table public.media_uploads enable row level security;
revoke all on public.media_uploads from public,anon,authenticated;
grant all on public.media_uploads to service_role;
create index if not exists media_uploads_created_idx on public.media_uploads(created_at);

-- Check current references before deleting a file. A URL can be used in several fields.
create or replace function public.media_is_referenced(p_tenant uuid,p_path text)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select coalesce((select strpos(t.config::text,p_path)>0 from public.tenants t where t.id=p_tenant),false)
$$;
revoke all on function public.media_is_referenced(uuid,text) from public,anon,authenticated;
grant execute on function public.media_is_referenced(uuid,text) to service_role;

create or replace function public.media_gc_candidates(p_limit integer)
returns table(path text,tenant_id uuid) language sql stable security definer
set search_path=pg_catalog,public as $$
  select m.path,m.tenant_id from public.media_uploads m
  where m.created_at<now()-interval '7 days'
    and not public.media_is_referenced(m.tenant_id,m.path)
  order by m.created_at limit greatest(1,least(coalesce(p_limit,100),100))
$$;
revoke all on function public.media_gc_candidates(integer) from public,anon,authenticated;
grant execute on function public.media_gc_candidates(integer) to service_role;

do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron')
    and exists(select 1 from pg_extension where extname='pg_net') then
    perform cron.unschedule(jobid) from cron.job where jobname='tenant-media-cleanup';
    perform cron.schedule('tenant-media-cleanup','30 3 * * *',$cron$
      select net.http_post(
        url := 'https://ezqelrhialezszepehco.supabase.co/functions/v1/media-management',
        headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',
          (select decrypted_secret from vault.decrypted_secrets where name='cron_secret')),
        body := '{"action":"cleanup"}'::jsonb
      );
    $cron$);
  end if;
end $$;
