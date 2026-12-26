-- Promotion conditions are evaluated for the whole visit in the tenant's timezone.
alter table public.promo_codes add column if not exists rules jsonb not null default '{}'::jsonb;

create or replace function public.promo_phone(p_phone text)
returns text language sql immutable set search_path=pg_catalog as $$
  select case when length(digits)=11 and left(digits,1) in ('7','8')
    then '7'||right(digits,10) else digits end
  from (select regexp_replace(coalesce(p_phone,''),'[^0-9]','','g') as digits) q
$$;

create or replace function public.owner_promo_codes_v2(p_slug text)
returns table(id uuid,code text,discount_kind text,discount_value integer,usage_limit integer,
  used_count integer,active boolean,starts_at timestamptz,ends_at timestamptz,rules jsonb)
language plpgsql security definer set search_path=public as $$
declare t uuid;
begin
  t:=public.owner_tenant(p_slug);
  return query select p.id,p.code,p.discount_kind,p.discount_value,p.usage_limit,p.used_count,
    p.active,p.starts_at,p.ends_at,p.rules from public.promo_codes p
    where p.tenant_id=t order by p.created_at desc;
end $$;

create or replace function public.owner_upsert_promo_v2(
  p_slug text,p_id uuid,p_code text,p_kind text,p_value integer,p_limit integer,p_active boolean,p_rules jsonb
) returns uuid language plpgsql security definer set search_path=public as $$
declare t uuid; v uuid; r jsonb:=coalesce(p_rules,'{}'::jsonb); scope text; audience text;
  sid uuid; cat text; day_text text; n integer; d1 date; d2 date; tm1 time; tm2 time;
  old_start timestamptz; old_end timestamptz;
begin
  t:=public.owner_tenant(p_slug);
  if jsonb_typeof(r) is distinct from 'object' then raise exception 'bad_promo'; end if;
  scope:=coalesce(r->>'scope','all'); audience:=coalesce(r->>'audience','all');
  if scope not in ('all','services','category','combo') or audience not in ('all','first','loyal','personal') then raise exception 'bad_promo'; end if;
  if r ? 'service_ids' and jsonb_typeof(r->'service_ids') <> 'array' then raise exception 'bad_promo'; end if;
  if r ? 'categories' and jsonb_typeof(r->'categories') <> 'array' then raise exception 'bad_promo'; end if;
  if r ? 'weekdays' and jsonb_typeof(r->'weekdays') <> 'array' then raise exception 'bad_promo'; end if;
  if scope in ('services','combo') and coalesce(jsonb_array_length(r->'service_ids'),0)=0 then raise exception 'bad_promo'; end if;
  if scope='combo' and jsonb_array_length(r->'service_ids') not between 2 and 3 then raise exception 'bad_promo'; end if;
  if scope='category' and coalesce(jsonb_array_length(r->'categories'),0)=0 then raise exception 'bad_promo'; end if;
  for sid in select value::uuid from jsonb_array_elements_text(coalesce(r->'service_ids','[]'::jsonb)) loop
    if not exists(select 1 from public.services where id=sid and tenant_id=t) then raise exception 'bad_promo'; end if;
  end loop;
  for cat in select value from jsonb_array_elements_text(coalesce(r->'categories','[]'::jsonb)) loop
    if not exists(select 1 from public.services where tenant_id=t and category=cat) then raise exception 'bad_promo'; end if;
  end loop;
  for day_text in select value from jsonb_array_elements_text(coalesce(r->'weekdays','[]'::jsonb)) loop
    if day_text !~ '^[1-7]$' then raise exception 'bad_promo'; end if;
  end loop;
  if audience='loyal' and (coalesce(r->>'min_visits','') !~ '^[0-9]{1,6}$' or (r->>'min_visits')::int < 1) then raise exception 'bad_promo'; end if;
  if audience='personal' and length(public.promo_phone(r->>'phone')) not between 10 and 15 then raise exception 'bad_promo'; end if;
  if coalesce(r->>'min_order_cents','0') !~ '^[0-9]{1,10}$' then raise exception 'bad_promo'; end if;
  if (r->>'min_order_cents')::bigint > 2147483647 then raise exception 'bad_promo'; end if;
  if nullif(r->>'date_from','') is not null then d1:=(r->>'date_from')::date; end if;
  if nullif(r->>'date_to','') is not null then d2:=(r->>'date_to')::date; end if;
  if d1 is not null and d2 is not null and d2<d1 then raise exception 'bad_promo'; end if;
  if nullif(r->>'time_from','') is not null or nullif(r->>'time_to','') is not null then
    if coalesce(r->>'time_from','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(r->>'time_to','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'bad_promo'; end if;
    tm1:=(r->>'time_from')::time; tm2:=(r->>'time_to')::time;
    if tm1>=tm2 then raise exception 'bad_promo'; end if;
  end if;
  if nullif(r->>'per_customer_limit','') is not null and
    ((r->>'per_customer_limit') !~ '^[0-9]{1,6}$' or (r->>'per_customer_limit')::int<1) then raise exception 'bad_promo'; end if;
  if p_id is not null then
    select starts_at,ends_at into old_start,old_end from public.promo_codes where id=p_id and tenant_id=t;
  end if;
  v:=public.owner_upsert_promo(p_slug,p_id,p_code,p_kind,p_value,p_limit,old_start,old_end,p_active);
  update public.promo_codes set rules=r where id=v and tenant_id=t;
  return v;
exception when invalid_text_representation or datetime_field_overflow or numeric_value_out_of_range then
  raise exception 'bad_promo';
end $$;

create table if not exists public.promo_visit_redemptions(
  promo_id uuid not null references public.promo_codes(id) on delete cascade,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  primary key(promo_id,booking_id)
);
alter table public.promo_visit_redemptions enable row level security;
revoke all on public.promo_visit_redemptions from public,anon,authenticated;

create or replace function public.apply_visit_promo(p_tenant uuid,p_ids uuid[],p_code text)
returns void language plpgsql security definer set search_path=public,extensions as $$
declare pc public.promo_codes; t public.tenants; first_b public.bookings; b record; r jsonb;
  scope text; audience text; phone text; local_start timestamp; total bigint; eligible bigint:=0;
  visits bigint; uses bigint; sid uuid; cats text[]; ids uuid[]; amount bigint; remaining bigint;
  discount bigint; applies boolean; i integer;
begin
  if nullif(btrim(p_code),'') is null then return; end if;
  select * into pc from public.promo_codes where tenant_id=p_tenant and code=upper(btrim(p_code)) and active for update;
  if not found then raise exception 'promo_invalid'; end if;
  if exists(select 1 from public.promo_visit_redemptions where promo_id=pc.id and booking_id=p_ids[1]) then return; end if;
  if (pc.starts_at is not null and pc.starts_at>now()) or (pc.ends_at is not null and pc.ends_at<now())
    or (pc.usage_limit is not null and pc.used_count>=pc.usage_limit) then raise exception 'promo_invalid'; end if;
  select * into t from public.tenants where id=p_tenant;
  select * into first_b from public.bookings where id=p_ids[1] and tenant_id=p_tenant;
  if not found then raise exception 'promo_invalid'; end if;
  r:=pc.rules; scope:=coalesce(r->>'scope','all'); audience:=coalesce(r->>'audience','all');
  phone:=public.promo_phone(first_b.customer_phone);
  local_start:=first_b.starts_at at time zone t.timezone;
  -- Serialize customer counters across different promotions for the same tenant.
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text||':'||phone,0));
  if nullif(r->>'date_from','') is not null and local_start::date<(r->>'date_from')::date
    or nullif(r->>'date_to','') is not null and local_start::date>(r->>'date_to')::date then raise exception 'promo_invalid'; end if;
  if coalesce(jsonb_array_length(r->'weekdays'),0)>0 and
    not exists(select 1 from jsonb_array_elements_text(r->'weekdays') d where d::int=extract(isodow from local_start)::int) then raise exception 'promo_invalid'; end if;
  if nullif(r->>'time_from','') is not null and
    (local_start::time<(r->>'time_from')::time or local_start::time>=(r->>'time_to')::time) then raise exception 'promo_invalid'; end if;
  if audience='personal' and phone<>public.promo_phone(r->>'phone') then raise exception 'promo_invalid'; end if;
  if audience in ('first','loyal') then
    select count(*) into visits from (
      select x.token_hash from public.bookings x where x.tenant_id=p_tenant
        and public.promo_phone(x.customer_phone)=phone and not(x.id=any(p_ids))
      group by x.token_hash having bool_and(x.status in ('done','cancelled')) and bool_or(x.status='done')
    ) completed;
    if audience='first' and (visits>0 or exists(select 1 from public.bookings x where x.tenant_id=p_tenant
      and public.promo_phone(x.customer_phone)=phone and not(x.id=any(p_ids)) and x.status in ('booked','arrived'))) then raise exception 'promo_invalid'; end if;
    if audience='loyal' and visits<coalesce((r->>'min_visits')::int,1) then raise exception 'promo_invalid'; end if;
  end if;
  if nullif(r->>'per_customer_limit','') is not null then
    select count(distinct x.token_hash) into uses from public.bookings x where x.tenant_id=p_tenant
      and x.promo_code=pc.code and public.promo_phone(x.customer_phone)=phone and not(x.id=any(p_ids));
    if uses>=(r->>'per_customer_limit')::int then raise exception 'promo_invalid'; end if;
  end if;
  select coalesce(sum(price_cents),0) into total from public.bookings where id=any(p_ids) and tenant_id=p_tenant;
  if total<coalesce((r->>'min_order_cents')::bigint,0) then raise exception 'promo_invalid'; end if;
  select coalesce(array_agg(value::uuid),'{}'::uuid[]) into ids from jsonb_array_elements_text(coalesce(r->'service_ids','[]'::jsonb));
  select coalesce(array_agg(value),'{}'::text[]) into cats from jsonb_array_elements_text(coalesce(r->'categories','[]'::jsonb));
  if scope='combo' and not (ids <@ array(select service_id from public.bookings where id=any(p_ids))) then raise exception 'promo_invalid'; end if;
  for b in select x.id,x.service_id,x.price_cents,s.category from public.bookings x
    join public.services s on s.id=x.service_id where x.id=any(p_ids) and x.tenant_id=p_tenant loop
    if scope in ('all','combo') or (scope='services' and b.service_id=any(ids)) or (scope='category' and b.category=any(cats)) then
      eligible:=eligible+b.price_cents;
    end if;
  end loop;
  if eligible<=0 then raise exception 'promo_invalid'; end if;
  remaining:=pc.discount_value;
  -- Preserve visit order for fixed discounts spread across eligible services.
  for i in 1..array_length(p_ids,1) loop
    select x.id,x.service_id,x.price_cents,s.category into b from public.bookings x
      join public.services s on s.id=x.service_id where x.id=p_ids[i] and x.tenant_id=p_tenant;
    applies:=scope in ('all','combo') or (scope='services' and b.service_id=any(ids)) or (scope='category' and b.category=any(cats));
    if not applies then continue; end if;
    if pc.discount_kind='percent' then discount:=floor(b.price_cents::numeric*least(pc.discount_value,100)/100);
    else discount:=least(b.price_cents,remaining); remaining:=remaining-discount; end if;
    update public.bookings set price_cents=price_cents-discount::int,discount_cents=discount::int,promo_code=pc.code where id=b.id;
  end loop;
  insert into public.promo_visit_redemptions(promo_id,booking_id) values(pc.id,p_ids[1]);
  update public.promo_codes set used_count=used_count+1 where id=pc.id;
end $$;
revoke all on function public.apply_visit_promo(uuid,uuid[],text) from public,anon,authenticated;

create or replace function public.create_booking_with_promo(
  p_slug text,p_service uuid,p_start timestamptz,p_name text,p_phone text,p_car text,p_key text,p_token text,
  p_consent text,p_promo text default null,p_source text default 'direct'
) returns table(booking_id uuid,resource_id uuid,starts_at timestamptz,ends_at timestamptz)
language plpgsql security definer set search_path=public,extensions as $$
declare t uuid; b record; existed boolean; src text;
begin
  select id into t from public.tenants where slug=p_slug;
  if t is null then raise exception 'tenant_not_found'; end if;
  -- Count simultaneous online visits for the same phone consistently.
  perform pg_advisory_xact_lock(hashtextextended(t::text||':'||public.promo_phone(p_phone),0));
  select exists(select 1 from public.bookings where tenant_id=t and idempotency_key=p_key) into existed;
  select * into b from public.create_booking(p_slug,p_service,p_start,p_name,p_phone,p_car,p_key,p_token,p_consent);
  if b.booking_id is null then raise exception 'booking_unavailable'; end if;
  if not existed then
    src:=lower(coalesce(p_source,'direct')); if src !~ '^[a-z0-9_-]{1,40}$' then src:='direct'; end if;
    update public.bookings set source=src where id=b.booking_id;
    perform public.apply_visit_promo(t,array[b.booking_id],p_promo);
  end if;
  booking_id:=b.booking_id; resource_id:=b.resource_id; starts_at:=b.starts_at; ends_at:=b.ends_at; return next;
end $$;

create or replace function public.create_booking_batch(
  p_slug text,p_services uuid[],p_start timestamptz,p_name text,p_phone text,p_car text,p_key text,p_token text,
  p_consent text,p_promo text default null,p_source text default 'direct'
) returns table(booking_id uuid,resource_id uuid,starts_at timestamptz,ends_at timestamptz,service_id uuid)
language plpgsql security definer set search_path=public,extensions as $$
declare t uuid; v_buffer int; v_next timestamptz; v_row record; i int; ids uuid[]:='{}'; existed boolean;
begin
  if coalesce(array_length(p_services,1),0) not between 1 and 3 then raise exception 'bad_request'; end if;
  if p_key is null or p_key !~ '^[A-Za-z0-9._:-]{16,128}$' then raise exception 'bad_idempotency_key'; end if;
  if p_token is null or p_token !~ '^[A-Fa-f0-9]{32,128}$' then raise exception 'bad_token'; end if;
  select id,coalesce(buffer_minutes,0) into t,v_buffer from public.tenants where slug=p_slug;
  if t is null then raise exception 'tenant_not_found'; end if;
  select exists(select 1 from public.bookings where tenant_id=t and idempotency_key=left(p_key,110)||':1') into existed;
  v_next:=p_start;
  for i in 1..array_length(p_services,1) loop
    perform set_config('booking.expected_start',v_next::text,true);
    select * into v_row from public.create_booking_with_promo(p_slug,p_services[i],v_next,p_name,p_phone,p_car,
      left(p_key,110)||':'||i::text,p_token,p_consent,null,p_source);
    if v_row.booking_id is null then raise exception 'booking_unavailable'; end if;
    ids:=array_append(ids,v_row.booking_id);
    booking_id:=v_row.booking_id; resource_id:=v_row.resource_id; starts_at:=v_row.starts_at;
    ends_at:=v_row.ends_at; service_id:=p_services[i]; return next;
    v_next:=v_row.ends_at+make_interval(mins=>v_buffer);
  end loop;
  if not existed then perform public.apply_visit_promo(t,ids,p_promo); end if;
end $$;

revoke all on function public.owner_promo_codes_v2(text),
  public.owner_upsert_promo_v2(text,uuid,text,text,integer,integer,boolean,jsonb) from public,anon;
grant execute on function public.owner_promo_codes_v2(text),
  public.owner_upsert_promo_v2(text,uuid,text,text,integer,integer,boolean,jsonb) to authenticated;
revoke all on function public.create_booking_with_promo(text,uuid,timestamptz,text,text,text,text,text,text,text,text),
  public.create_booking_batch(text,uuid[],timestamptz,text,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.create_booking_with_promo(text,uuid,timestamptz,text,text,text,text,text,text,text,text),
  public.create_booking_batch(text,uuid[],timestamptz,text,text,text,text,text,text,text,text) to service_role;
notify pgrst,'reload schema';
