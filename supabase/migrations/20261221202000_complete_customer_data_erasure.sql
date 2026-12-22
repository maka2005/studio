-- Keep customer erasure and retention cleanup aligned across records, tokens,
-- push endpoints, Telegram links, reviews, waitlist entries, and queued payloads.

create or replace function public.erase_customer_linked_data(
  p_tenant uuid,
  p_booking_ids uuid[],
  p_waitlist_ids uuid[],
  p_phone_digits text
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from public.notification_jobs n
  where n.tenant_id = p_tenant
    and (
      (
        n.booking_id = any(coalesce(p_booking_ids, '{}'::uuid[]))
        and n.kind <> 'waitlist_offer'
      )
      or (
        n.kind = 'waitlist_offer'
        and n.payload->>'waitlist_id' = any (
          coalesce(array(select x::text from unnest(p_waitlist_ids) x), '{}'::text[])
        )
      )
      or (
        n.kind = 'waitlist_interest'
        and p_phone_digits <> ''
        and regexp_replace(coalesce(n.payload->>'phone', ''), '[^0-9]', '', 'g') = p_phone_digits
      )
    );

  delete from public.push_subscriptions ps
  where ps.tenant_id = p_tenant
    and ps.subject_hash in (
      select encode(b.token_hash, 'hex')
      from public.bookings b
      where b.tenant_id = p_tenant and b.id = any(coalesce(p_booking_ids, '{}'::uuid[]))
    );

  delete from public.booking_telegram_link_codes c
  where c.tenant_id = p_tenant and c.booking_id = any(coalesce(p_booking_ids, '{}'::uuid[]));
  delete from public.booking_telegram_links l
  where l.tenant_id = p_tenant and l.booking_id = any(coalesce(p_booking_ids, '{}'::uuid[]));
end
$$;
revoke all on function public.erase_customer_linked_data(uuid,uuid[],uuid[],text)
  from public, anon, authenticated;
grant execute on function public.erase_customer_linked_data(uuid,uuid[],uuid[],text)
  to service_role;

create or replace function public.owner_erase_customer(p_booking uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_tenant uuid;
  v_phone_digits text;
  v_user uuid;
  v_booking_ids uuid[];
  v_waitlist_ids uuid[];
begin
  v_tenant := public.owner_booking_tenant(p_booking);

  select regexp_replace(coalesce(b.customer_phone, ''), '[^0-9]', '', 'g'), b.user_id
    into v_phone_digits, v_user
  from public.bookings b
  where b.id = p_booking and b.tenant_id = v_tenant;
  if not found then raise exception 'not_found'; end if;

  select coalesce(array_agg(b.id), array[p_booking]::uuid[])
    into v_booking_ids
  from public.bookings b
  where b.tenant_id = v_tenant
    and (
      b.id = p_booking
      or (v_phone_digits <> '' and regexp_replace(coalesce(b.customer_phone, ''), '[^0-9]', '', 'g') = v_phone_digits)
      or (v_user is not null and b.user_id = v_user)
    );

  select coalesce(array_agg(w.id), '{}'::uuid[])
    into v_waitlist_ids
  from public.waitlist w
  where w.tenant_id = v_tenant
    and v_phone_digits <> ''
    and regexp_replace(coalesce(w.customer_phone, ''), '[^0-9]', '', 'g') = v_phone_digits;

  perform public.erase_customer_linked_data(v_tenant, v_booking_ids, v_waitlist_ids, v_phone_digits);

  delete from public.booking_reviews r
  where r.tenant_id = v_tenant and r.booking_id = any(v_booking_ids);
  delete from public.waitlist w
  where w.tenant_id = v_tenant and w.id = any(v_waitlist_ids);

  update public.bookings b
  set customer_name = 'Удалено', customer_phone = '', car = 'Удалено', user_id = null,
      token_hash = digest(gen_random_bytes(32), 'sha256'),
      idempotency_key = 'erased:' || b.id::text
  where b.tenant_id = v_tenant and b.id = any(v_booking_ids);
end
$$;
revoke all on function public.owner_erase_customer(uuid) from public, anon;
grant execute on function public.owner_erase_customer(uuid) to authenticated;

create or replace function public.cleanup_expired_customer_data()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_tenant record;
  v_cutoff timestamptz;
  v_booking_ids uuid[];
  v_waitlist_ids uuid[];
  v_phone_digits text;
  v_bookings_count int := 0;
  v_waitlist_count int := 0;
  v_comments_count int := 0;
  v_changed int;
begin
  for v_tenant in
    select t.id, (t.config->'legal'->>'retention_days')::int as days
    from public.tenants t
    where case
      when coalesce(t.config->'legal'->>'retention_days', '') ~ '^[1-9][0-9]{0,4}$'
        then (t.config->'legal'->>'retention_days')::int between 1 and 36500
      else false
    end
  loop
    v_cutoff := now() - make_interval(days => v_tenant.days);

    select coalesce(array_agg(b.id), '{}'::uuid[])
      into v_booking_ids
    from public.bookings b
    where b.tenant_id = v_tenant.id
      and greatest(b.ends_at, b.starts_at) < v_cutoff;

    select coalesce(array_agg(w.id), '{}'::uuid[])
      into v_waitlist_ids
    from public.waitlist w
    where w.tenant_id = v_tenant.id and w.created_at < v_cutoff;

    perform public.erase_customer_linked_data(v_tenant.id, v_booking_ids, v_waitlist_ids, '');

    -- Old waitlist notification payloads predate waitlist_id. Remove those by
    -- the stored phone only when the job itself is past this tenant's cutoff.
    delete from public.notification_jobs n
    where n.tenant_id = v_tenant.id
      and n.kind = 'waitlist_interest'
      and n.created_at < v_cutoff
      and exists (
        select 1 from public.waitlist w
        where w.tenant_id = v_tenant.id and w.id = any(v_waitlist_ids)
          and regexp_replace(coalesce(n.payload->>'phone', ''), '[^0-9]', '', 'g')
              = regexp_replace(coalesce(w.customer_phone, ''), '[^0-9]', '', 'g')
      );

    update public.booking_reviews r
    set comment = ''
    where r.tenant_id = v_tenant.id
      and r.booking_id = any(v_booking_ids)
      and r.comment <> '';
    get diagnostics v_changed = row_count;
    v_comments_count := v_comments_count + v_changed;

    update public.bookings b
    set customer_name = 'Удалено', customer_phone = '', car = 'Удалено', user_id = null,
        token_hash = digest(gen_random_bytes(32), 'sha256'),
        idempotency_key = 'expired:' || b.id::text
    where b.tenant_id = v_tenant.id and b.id = any(v_booking_ids)
      and b.customer_name <> 'Удалено';
    get diagnostics v_changed = row_count;
    v_bookings_count := v_bookings_count + v_changed;

    delete from public.waitlist w
    where w.tenant_id = v_tenant.id and w.id = any(v_waitlist_ids);
    get diagnostics v_changed = row_count;
    v_waitlist_count := v_waitlist_count + v_changed;
  end loop;

  return jsonb_build_object(
    'anonymized_bookings', v_bookings_count,
    'scrubbed_reviews', v_comments_count,
    'deleted_waitlist_entries', v_waitlist_count
  );
end
$$;
revoke all on function public.cleanup_expired_customer_data() from public, anon, authenticated;
grant execute on function public.cleanup_expired_customer_data() to service_role;

notify pgrst, 'reload schema';
