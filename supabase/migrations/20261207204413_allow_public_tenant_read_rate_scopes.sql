-- Public tenant config and review reads were moved behind public-api.
-- Permit their scopes in the central rate-limit guard so valid requests
-- are not rejected as if the caller had exhausted the limit.
create or replace function public.consume_public_rate(
  p_scope text,
  p_key text,
  p_limit integer,
  p_window integer
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, auth, pg_temp
as $$
begin
  if p_scope not in (
    'slots', 'booking_read', 'bookings_read', 'booking_cancel', 'waitlist',
    'review', 'admin_login', 'customer_telegram', 'customer_telegram_status',
    'account_recovery', 'booking_reschedule', 'waitlist_read',
    'waitlist_cancel', 'waitlist_claim', 'push_subscribe',
    'tenant_config', 'public_reviews'
  ) or p_key is null or length(p_key) < 4
    or p_limit not between 1 and 1000
    or p_window not between 1 and 86400 then
    return false;
  end if;

  return public.hit_limit(
    'public:' || p_scope || ':' || md5(p_key),
    p_limit,
    p_window
  );
end;
$$;

revoke all on function public.consume_public_rate(text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_public_rate(text, text, integer, integer)
  to service_role;
