import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261221202000_complete_customer_data_erasure.sql'),
  'utf8',
);

describe('customer data erasure', () => {
  it('removes records and token-linked data through one internal helper', () => {
    expect(migration).toContain('public.erase_customer_linked_data(');
    expect(migration).toContain('public.push_subscriptions');
    expect(migration).toContain("encode(b.token_hash, 'hex')");
    expect(migration).toContain('public.booking_telegram_link_codes');
    expect(migration).toContain('public.booking_telegram_links');
    expect(migration).toContain("n.payload->>'waitlist_id'");
    expect(migration).toContain("n.kind <> 'waitlist_offer'");
  });

  it('erases a customer across same-tenant bookings, reviews, and waitlist rows', () => {
    expect(migration).toContain('public.owner_booking_tenant(p_booking)');
    expect(migration).toContain('regexp_replace(coalesce(b.customer_phone');
    expect(migration).toContain('delete from public.booking_reviews');
    expect(migration).toContain('delete from public.waitlist w');
    expect(migration).toContain("idempotency_key = 'erased:' || b.id::text");
    expect(migration).toContain(
      'grant execute on function public.owner_erase_customer(uuid) to authenticated',
    );
  });

  it('retention cleanup removes linked data before anonymizing old bookings', () => {
    expect(migration).toContain(
      "perform public.erase_customer_linked_data(v_tenant.id, v_booking_ids, v_waitlist_ids, '')",
    );
    expect(migration).toContain("comment = ''");
    expect(migration).toContain("idempotency_key = 'expired:' || b.id::text");
    expect(migration).toContain('delete from public.waitlist w');
    expect(migration).toContain(
      'grant execute on function public.cleanup_expired_customer_data() to service_role',
    );
  });
});
