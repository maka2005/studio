create or replace function public.owner_payments_page(
  p_slug text,
  p_limit integer default 10,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '5s'
as $$
declare
  v_tenant uuid := public.owner_tenant(p_slug);
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_items jsonb;
  v_has_more boolean;
begin
  select coalesce(jsonb_agg(to_jsonb(page) order by page.received_at desc, page.id desc), '[]'::jsonb)
    into v_items
  from (
    select id, amount_kzt, method, status, received_at, period_start, period_end,
           note, refund_reason, created_at, plan_code, period_months
    from public.saas_payments
    where tenant_id = v_tenant
    order by received_at desc, id desc
    limit v_limit offset v_offset
  ) page;

  select exists (
    select 1 from public.saas_payments
    where tenant_id = v_tenant
    order by received_at desc, id desc
    offset (v_offset + v_limit) limit 1
  ) into v_has_more;

  return jsonb_build_object('items', v_items, 'has_more', v_has_more);
end;
$$;

revoke all on function public.owner_payments_page(text, integer, integer) from public, anon;
grant execute on function public.owner_payments_page(text, integer, integer) to authenticated;

create index if not exists saas_payments_tenant_history_idx
  on public.saas_payments(tenant_id, received_at desc, id desc);
