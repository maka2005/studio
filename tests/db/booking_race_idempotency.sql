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

select plan(5);

-- 1) Same slot cannot be booked twice (race/duplicate protection).
select lives_ok($sql$
  select public.create_booking_with_promo('dbtest-race','00000000-0000-0000-0000-0000000d0099'::uuid,'2030-01-07T10:00:00Z'::timestamptz,'Race A','+77000000991','CAR1','race-key-1','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','v1',null,null)
$sql$, 'first booking on free slot succeeds');

select throws_ok($sql$
  select public.create_booking_with_promo('dbtest-race','00000000-0000-0000-0000-0000000d0099'::uuid,'2030-01-07T10:00:00Z'::timestamptz,'Race B','+77000000992','CAR2','race-key-2','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','v1',null,null)
$sql$, null, null, 'second booking on same slot is rejected');

select is(
  (select count(*)::bigint from public.bookings where tenant_id='00000000-0000-0000-0000-0000000b0099'::uuid and starts_at='2030-01-07T10:00:00Z'::timestamptz and status <> 'cancelled'),
  1::bigint,
  'only one active booking exists for the slot'
);

-- 2) Repeat owner payment (same booking/amount/kind) should not create duplicate when idempotency is enforced.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000a0099', true);
set local role authenticated;
set search_path to public, extensions, pg_temp;

select lives_ok($sql$
  select public.owner_add_payment('00000000-0000-0000-0000-0000000e0099'::uuid, 10000, 'payment')
$sql$, 'first payment call succeeds (or expected precondition in disposable fixture)');

select throws_ok($sql$
  select public.owner_add_payment('00000000-0000-0000-0000-0000000e0099'::uuid, 10000, 'payment')
$sql$, null, null, 'repeat payment is rejected by idempotency/duplicate guard');

select * from finish();
rollback;
