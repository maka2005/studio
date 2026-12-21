-- 1) Trial period setting: align the administrator limit (1..60 days) with
-- platform_create_tenant_system and getTrialDays in the platform-admin Edge Function.
-- Previously 61..90 saved fine but every self-signup/connect request then failed
-- with bad_duration (DB check) or silently used 14 days (getTrialDays fallback).
create or replace function public.platform_set_setting(p_actor uuid, p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'extensions', 'auth', 'pg_temp'
as $$
declare n int;
begin
  perform public.platform_assert(p_actor);
  if p_key = 'billing_enabled' then
    if jsonb_typeof(p_value) is distinct from 'boolean' then raise exception 'bad_value'; end if;
    insert into public.platform_settings(key, value, updated_at) values (p_key, p_value, now())
      on conflict (key) do update set value = excluded.value, updated_at = now();
    perform public.platform_log(p_actor, 'settings.update', null, jsonb_build_object('key', p_key, 'value', p_value));
    return;
  end if;
  if p_key not in ('trial_days', 'grace_days') then raise exception 'bad_setting'; end if;
  begin n := (p_value #>> '{}')::int; exception when others then raise exception 'bad_value'; end;
  if (p_key = 'trial_days' and (n < 1 or n > 60)) or (p_key = 'grace_days' and (n < 0 or n > 30)) then raise exception 'bad_value'; end if;
  insert into public.platform_settings(key, value, updated_at) values (p_key, to_jsonb(n), now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  perform public.platform_log(p_actor, 'settings.update', null, jsonb_build_object('key', p_key, 'value', n));
end $$;

-- 2) Waitlist offer claim: never book into a paused/closed organization and treat
-- an offer for an already started slot as unavailable instead of a generic 503.
create or replace function public.waitlist_claim(p_offer_token text)
returns table(booking_id uuid, token text, starts_at timestamp with time zone, ends_at timestamp with time zone, service_id uuid)
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'extensions', 'auth', 'pg_temp'
as $$
declare
  w waitlist;
  v_slug text;
  v_token text;
  v_key text;
  b record;
begin
  if p_offer_token is null or p_offer_token !~ '^[A-Fa-f0-9]{32,128}$' then
    raise exception 'not_found';
  end if;
  select * into w from waitlist
  where offer_token_hash = encode(digest(p_offer_token, 'sha256'), 'hex')
  for update;
  if not found then raise exception 'not_found'; end if;
  if w.status <> 'waiting' or w.offer_slot is null
     or w.offer_expires_at is null or w.offer_expires_at <= now() then
    raise exception 'offer_unavailable';
  end if;
  select slug into v_slug from tenants where id = w.tenant_id;
  if v_slug is null then raise exception 'not_found'; end if;
  if not public.tenant_booking_open(v_slug) then raise exception 'booking_closed'; end if;
  if w.offer_slot <= now() then raise exception 'offer_unavailable'; end if;

  v_token := encode(gen_random_bytes(16), 'hex');
  v_key := 'wl:' || replace(w.id::text, '-', '') || encode(gen_random_bytes(6), 'hex');
  select cb.* into b from public.create_booking(
    v_slug, w.service_id, w.offer_slot, w.customer_name, w.customer_phone,
    w.car, v_key, v_token, w.consent_version
  ) cb;
  if b.booking_id is null then raise exception 'slot_taken'; end if;

  update waitlist
  set status = 'contacted', offer_booking_id = b.booking_id,
      offer_token = null, offer_token_hash = null,
      offer_slot = null, offer_expires_at = null, updated_at = now()
  where id = w.id;
  update notification_jobs
  set payload = payload || jsonb_build_object('token', v_token, 'source', 'waitlist')
  where booking_id = b.booking_id and kind = 'booking_created';

  booking_id := b.booking_id; token := v_token;
  starts_at := b.starts_at; ends_at := b.ends_at; service_id := w.service_id;
  return next;
end $$;

-- 3) Waitlist offer release: do not offer a slot when the organization is closed
-- for booking, the service is inactive, or the freed booking is already in the past.
create or replace function public.waitlist_release_offer()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'extensions', 'auth', 'pg_temp'
as $$
declare
  v_tz text;
  v_slug text;
  v_service text;
  v_day date;
  v_offer text;
  v_token text;
  w record;
begin
  if tg_op <> 'UPDATE' or old.status <> 'booked' then return null; end if;
  if new.status <> 'cancelled' and new.starts_at is not distinct from old.starts_at then
    return null;
  end if;
  select timezone, slug into v_tz, v_slug from tenants where id = old.tenant_id;
  if v_tz is null then return null; end if;
  if not public.tenant_booking_open(v_slug) then return null; end if;
  if old.starts_at <= now() then return null; end if;
  select name into v_service from services
  where tenant_id = old.tenant_id and id = old.service_id and active;
  if v_service is null then return null; end if;
  v_day := (old.starts_at at time zone v_tz)::date;

  for w in
    select id from waitlist
    where tenant_id = old.tenant_id and service_id = old.service_id
      and preferred_day = v_day and status = 'waiting'
  loop
    v_offer := encode(gen_random_bytes(16), 'hex');
    update waitlist
    set offer_slot = old.starts_at,
        offer_expires_at = now() + interval '2 hours',
        offer_token = v_offer,
        offer_token_hash = encode(digest(v_offer, 'sha256'), 'hex'),
        updated_at = now()
    where id = w.id;
    select payload->>'token' into v_token from notification_jobs
    where kind = 'waitlist_interest' and dedupe_key = 'waitlist:' || w.id::text
    order by created_at desc limit 1;
    insert into notification_jobs(tenant_id,kind,booking_id,dedupe_key,payload)
    values(old.tenant_id,'waitlist_offer',old.id,
      'waitlist_offer:' || w.id::text || ':' || old.starts_at::text,
      jsonb_build_object('waitlist_id', w.id, 'offer_token', v_offer,
        'service', coalesce(v_service, ''), 'day', v_day, 'slot', old.starts_at,
        'tenant_slug', v_slug, 'token', v_token))
    on conflict (dedupe_key) do update
      set payload = excluded.payload, status = 'pending', attempts = 0,
          run_after = now(), lease_until = null, last_error = null;
  end loop;
  return null;
end $$;
