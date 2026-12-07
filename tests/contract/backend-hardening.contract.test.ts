import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('backend hardening migration', () => {
  const migration = read(
    'supabase/migrations/20261208120000_harden_owner_authorization_and_payment_flows.sql',
  );

  it('denies owner RPC access when the caller has no tenant role', () => {
    expect(
      migration.match(/actor_role is null or actor_role not in \('owner','manager'\)/g),
    ).toHaveLength(4);
    expect(migration).toContain("public.member_role(t) is distinct from 'owner'");
  });

  it('validates payment input before inserting into the billing ledger', () => {
    expect(migration).toContain("raw_amount !~ '^[1-9][0-9]{0,9}$'");
    expect(migration).toContain('period_end <= period_start');
    expect(migration).toContain("payment_method not in ('cash','kaspi','transfer','card','other')");
    expect(migration.indexOf("raise exception 'bad_method'")).toBeLessThan(
      migration.indexOf('insert into public.saas_payments'),
    );
  });

  it('limits password-reset audit writes to the service role', () => {
    expect(migration).toContain(
      'owner_team_password_reset_audit(text,uuid,uuid,text)\n  from public,anon,authenticated;',
    );
    expect(migration).toContain(
      'owner_team_password_reset_audit(text,uuid,uuid,text)\n  to service_role;',
    );
  });
});
