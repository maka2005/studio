-- Keep owner billing requests disabled during early access, but allow trusted
-- platform-admin RPCs (which run through the service-role client) to manage
-- payments and subscriptions.
create or replace function public.platform_billing_gate()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- platform-admin Edge Function authenticates the user and checks
  -- platform_admins before invoking any write RPC with service_role.
  if coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    return new;
  end if;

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
end
$$;
