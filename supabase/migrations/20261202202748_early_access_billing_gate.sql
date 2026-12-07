-- Temporary early-access mode: new trials last 14 days and paid subscription
-- requests stay disabled until Renvio is ready to accept payments.
insert into public.platform_settings(key, value, updated_at)
values ('trial_days', '14'::jsonb, now()), ('billing_enabled', 'false'::jsonb, now())
on conflict (key) do update set value = excluded.value, updated_at = now();

create or replace function public.platform_setting_bool(p_key text, p_default boolean)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select (value #>> '{}')::boolean from public.platform_settings where key = p_key), p_default)
$$;
revoke all on function public.platform_setting_bool(text, boolean) from public, anon, authenticated;
grant execute on function public.platform_setting_bool(text, boolean) to service_role;

create or replace function public.platform_set_setting(p_actor uuid, p_key text, p_value jsonb)
returns void
language plpgsql security definer set search_path = public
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
  if (p_key = 'trial_days' and (n < 1 or n > 90)) or (p_key = 'grace_days' and (n < 0 or n > 30)) then raise exception 'bad_value'; end if;
  insert into public.platform_settings(key, value, updated_at) values (p_key, to_jsonb(n), now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  perform public.platform_log(p_actor, 'settings.update', null, jsonb_build_object('key', p_key, 'value', n));
end $$;

create or replace function public.owner_available_plans()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'forbidden'; end if;
  if not public.platform_setting_bool('billing_enabled', false) then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'code', code, 'name', name, 'price_kzt', price_kzt,
      'period_months', period_months, 'description', description
    ) order by sort_order)
    from public.plans
    where is_active and code <> 'LEGACY'
  ), '[]'::jsonb);
end $$;

create or replace function public.owner_request_manual_payment(
  p_slug text,
  p_plan_code text,
  p_months integer,
  p_idempotency_key text,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_tenant uuid;
  v_plan public.plans;
  v_sub_end timestamptz;
  v_start timestamptz;
  v_end timestamptz;
  v_amount integer;
  v_fingerprint text;
  v_existing public.saas_payments;
  v_id uuid;
begin
  v_tenant := public.owner_tenant(p_slug);
  if public.owner_access(p_slug) <> 'owner' then raise exception 'forbidden'; end if;
  if not public.platform_setting_bool('billing_enabled', false) then raise exception 'billing_paused'; end if;
  if length(coalesce(p_idempotency_key, '')) not between 8 and 128 then raise exception 'bad_idempotency_key'; end if;
  if p_months is null or p_months not in (1,3,6,12) then raise exception 'bad_period'; end if;

  select * into v_plan from public.plans
  where code = upper(btrim(coalesce(p_plan_code, ''))) and is_active and code <> 'LEGACY';
  if not found then raise exception 'plan_not_found'; end if;
  v_amount := v_plan.price_kzt * p_months;
  if v_amount is null or v_amount <= 0 or v_amount > 100000000 then raise exception 'bad_amount'; end if;

  select s.ends_at into v_sub_end from public.subscriptions s where s.tenant_id = v_tenant
  order by (s.status in ('trial','active','grace','scheduled')) desc, s.created_at desc limit 1;
  v_start := greatest(now(), coalesce(v_sub_end, now()));
  v_end := v_start + make_interval(months => p_months);
  v_fingerprint := md5(jsonb_build_object(
    'tenant', v_tenant, 'plan', v_plan.code, 'months', p_months,
    'amount', v_amount, 'actor', auth.uid()
  )::text);

  select * into v_existing from public.saas_payments where idempotency_key = p_idempotency_key;
  if found then
    if v_existing.tenant_id <> v_tenant or v_existing.created_by is distinct from auth.uid()
       or v_existing.idempotency_key <> p_idempotency_key or v_existing.plan_code is distinct from v_plan.code
       or v_existing.period_months is distinct from p_months then raise exception 'idempotency_conflict'; end if;
    return jsonb_build_object('id', v_existing.id, 'status', v_existing.status,
      'amount_kzt', v_existing.amount_kzt, 'replayed', true);
  end if;

  insert into public.saas_payments(
    tenant_id, subscription_id, amount_kzt, period_start, period_end, method,
    status, received_at, note, created_by, request_fingerprint, idempotency_key,
    plan_code, period_months
  )
  select v_tenant, s.id, v_amount, v_start, v_end, 'transfer', 'pending', now(),
    format('Заявка владельца: %s × %s мес.%s', v_plan.code, p_months,
      case when nullif(btrim(coalesce(p_note, '')), '') is null then '' else '. ' || btrim(p_note) end),
    auth.uid(), v_fingerprint, p_idempotency_key, v_plan.code, p_months
  from (select id from public.subscriptions where tenant_id = v_tenant
        order by (status in ('trial','active','grace','scheduled')) desc, created_at desc limit 1) s
  returning id into v_id;
  if v_id is null then raise exception 'subscription_not_found'; end if;

  insert into public.platform_audit_logs(actor_id, action, tenant_id, payload)
  values (auth.uid(), 'owner.manual_payment_requested', v_tenant,
    jsonb_build_object('payment_id', v_id, 'plan_code', v_plan.code, 'months', p_months, 'amount_kzt', v_amount));
  return jsonb_build_object('id', v_id, 'status', 'pending', 'amount_kzt', v_amount,
    'period_start', v_start, 'period_end', v_end);
end $$;

create or replace function public.platform_billing_gate()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if public.platform_setting_bool('billing_enabled', false) then return new; end if;
  if tg_table_name = 'saas_payments' then
    if tg_op = 'INSERT' or (new.status = 'paid' and old.status is distinct from new.status) then
      raise exception 'billing_paused';
    end if;
  elsif tg_table_name = 'subscriptions' then
    if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from new.status)
       and exists (select 1 from public.plans where id = new.plan_id and price_kzt > 0) then
      raise exception 'billing_paused';
    end if;
  elsif tg_table_name = 'platform_billing_documents' then
    raise exception 'billing_paused';
  end if;
  return new;
end $$;
revoke all on function public.platform_billing_gate() from public, anon, authenticated;

drop trigger if exists platform_billing_gate_payments on public.saas_payments;
create trigger platform_billing_gate_payments before insert or update on public.saas_payments
for each row execute function public.platform_billing_gate();

drop trigger if exists platform_billing_gate_subscriptions on public.subscriptions;
create trigger platform_billing_gate_subscriptions before insert or update on public.subscriptions
for each row execute function public.platform_billing_gate();

drop trigger if exists platform_billing_gate_documents on public.platform_billing_documents;
create trigger platform_billing_gate_documents before insert or update on public.platform_billing_documents
for each row execute function public.platform_billing_gate();
