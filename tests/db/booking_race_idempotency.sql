-- Booking race/idempotency checks (pgTAP style).
-- NEVER run against production. Disposable Supabase branch only.
-- Run: set app.db_test_branch = '1'; then execute this file.

begin;
create extension if not exists pgtap with schema extensions;
do $guard$
begin
  if coalesce(current_setting('app.db_test_branch', true), '') <> '1' then
    raise exception 'refusing DB tests: use a disposable branch only (set app.db_test_branch = 1)';
  end if;
end $guard$;
set search_path to public, extensions, pg_temp;

insert into auth.users(id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-0000000a0099'::uuid,'authenticated','authenticated','dbtest-race@example.invalid',now(),now())
on conflict (id) do nothing;

insert into public.tenants(id, slug, status, timezone, buffer_minutes, config)
values ('00000000-0000-0000-0000-0000000b0099'::uuid,'dbtest-race','live','UTC',0,
  jsonb_build_object('hours', jsonb_build_object('mon', jsonb_build_array('09:00','18:00'))))
on conflict (id) do nothing;
insert into public.tenant_members(tenant_id,user_id,role)
values ('00000000-0000-0000-0000-0000000b0099'::uuid,'00000000-0000-0000-0000-0000000a0099'::uuid,'owner')
on conflict do nothing;
insert into public.resources(id,tenant_id,name)
values ('00000000-0000-0000-0000-0000000c0099'::uuid,'00000000-0000-0000-0000-0000000b0099'::uuid,'Race resource')
on conflict (id) do nothing;
insert into public.services(id,tenant_id,name,price_cents,duration_minutes,active)
values ('00000000-0000-0000-0000-0000000d0099'::uuid,'00000000-0000-0000-0000-0000000b0099'::uuid,'Race service',10000,60,true)
on conflict (id) do nothing;
insert into public.services(id,tenant_id,name,price_cents,duration_minutes,active)
values
  ('00000000-0000-0000-0000-0000000d0100','00000000-0000-0000-0000-0000000b0099','Long service',10000,90,true),
  ('00000000-0000-0000-0000-0000000d0101','00000000-0000-0000-0000-0000000b0099','Too long',10000,600,true)
on conflict (id) do nothing;

create temporary table test_slot as select (date_trunc('week', now() at time zone 'UTC') at time zone 'UTC') + interval '14 days 10 hours' as slot;
select plan(9);

-- 1) Same slot cannot be booked twice (race/duplicate protection).
select lives_ok($sql$
  select public.create_booking_with_promo('dbtest-race','00000000-0000-0000-0000-0000000d0099'::uuid,(select slot from test_slot),'Race A','+77000000991','CAR1','race-key-00000001','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','v1',null,null)
$sql$, 'first booking on free slot succeeds');

select throws_ok($sql$
  select public.create_booking_with_promo('dbtest-race','00000000-0000-0000-0000-0000000d0099'::uuid,(select slot from test_slot),'Race B','+77000000992','CAR2','race-key-00000002','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','v1',null,null)
$sql$, null, null, 'second booking on same slot is rejected');

select is(
  (select count(*)::bigint from public.bookings where tenant_id='00000000-0000-0000-0000-0000000b0099'::uuid and starts_at=(select slot from test_slot) and status <> 'cancelled'),
  1::bigint,
  'only one active booking exists for the slot'
);

-- 2) A retry with the same key returns the original booking.
select is(
  (select booking_id from public.create_booking_with_promo('dbtest-race','00000000-0000-0000-0000-0000000d0099'::uuid,(select slot from test_slot),'Race A','+77000000991','CAR1','race-key-00000001','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','v1',null,null)),
  (select id from public.bookings where tenant_id='00000000-0000-0000-0000-0000000b0099'::uuid and idempotency_key='race-key-00000001'),
  'retry returns the original booking'
);
select is(
  (select count(*)::bigint from public.bookings where tenant_id='00000000-0000-0000-0000-0000000b0099'::uuid),
  1::bigint,
  'retry did not create another booking'
);

-- 3) Services must fit before closing, including services longer than the day.
select is(
  (select count(*)::bigint from public.get_slots('dbtest-race','00000000-0000-0000-0000-0000000d0100',(select (slot at time zone 'UTC')::date from test_slot))
   where slot + interval '90 minutes' > (select ((slot at time zone 'UTC')::date::timestamp at time zone 'UTC') + interval '18 hours' from test_slot)),
  0::bigint, 'no slot extends past closing'
);
select is(
  (select count(*)::bigint from public.get_slots('dbtest-race','00000000-0000-0000-0000-0000000d0101',(select (slot at time zone 'UTC')::date from test_slot))),
  0::bigint, 'service longer than opening hours has no slots'
);
select throws_ok($sql$
  select public.create_booking_with_promo('dbtest-race','00000000-0000-0000-0000-0000000d0100',
    (select ((slot at time zone 'UTC')::date::timestamp at time zone 'UTC') + interval '17 hours' from test_slot),
    'Race C','+77000000993','CAR3','race-key-00000003','cccccccccccccccccccccccccccccccc','v1',null,null)
$sql$, null, null, 'booking beyond closing is rejected');
update public.tenants set config=config || '{"breaks":{"mon":[["13:00","14:00"]]}}'::jsonb
where id='00000000-0000-0000-0000-0000000b0099';
select is(
  (select count(*)::bigint from public.get_slots('dbtest-race','00000000-0000-0000-0000-0000000d0100',(select (slot at time zone 'UTC')::date from test_slot))
   where free and slot < (select ((slot at time zone 'UTC')::date::timestamp at time zone 'UTC') + interval '14 hours' from test_slot)
     and slot + interval '90 minutes' > (select ((slot at time zone 'UTC')::date::timestamp at time zone 'UTC') + interval '13 hours' from test_slot)),
  0::bigint, 'slots overlapping a break are unavailable'
);

select * from finish();
rollback;
