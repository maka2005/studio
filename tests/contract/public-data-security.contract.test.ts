import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('public data security contract', () => {
  it('loads public tenant config through the rate-limited API', () => {
    const tenant = read('src/lib/tenant.ts');
    const edge = read('supabase/functions/public-api/index.ts');
    const migration = read(
      'supabase/migrations/20261207131322_harden_public_tenant_reads_and_rpc.sql',
    );

    expect(tenant).toContain("action: 'tenant_config'");
    expect(edge).toContain("p.action === 'tenant_config'");
    expect(edge).toContain("rate('tenant_config'");
    expect(edge).toContain("'public_tenant_config'");
    expect(migration).toContain('create or replace function public.public_tenant_config');
    expect(migration).toContain("set search_path = ''");
  });

  it('routes public reviews through the rate-limited API and limits direct grants', () => {
    const api = read('src/lib/api.ts');
    const edge = read('supabase/functions/public-api/index.ts');
    const migration = read(
      'supabase/migrations/20261207131322_harden_public_tenant_reads_and_rpc.sql',
    );

    expect(api).toContain("action: 'reviews'");
    expect(edge).toContain("rate('public_reviews'");
    for (const rpc of ['get_slots', 'get_booking', 'published_reviews', 'tenant_booking_open']) {
      expect(migration).toContain(`revoke all on function public.${rpc}`);
      expect(migration).toContain(`grant execute on function public.${rpc}`);
    }
    expect(migration).toContain('revoke select on table public.tenants from anon, authenticated');
    expect(migration).toContain('revoke select on table public.services from anon, authenticated');
  });

  it('allows the public tenant read scopes in the central rate limiter', () => {
    const migration = read(
      'supabase/migrations/20261207204413_allow_public_tenant_read_rate_scopes.sql',
    );

    expect(migration).toContain("'tenant_config', 'public_reviews'");
    expect(migration).toContain('grant execute on function public.consume_public_rate');
    expect(migration).toContain('to service_role');
  });

  it('relocates relocatable extensions and hardens SECURITY DEFINER search paths', () => {
    const migration = read(
      'supabase/migrations/20261207151913_relocate_relocatable_extensions.sql',
    );

    expect(migration).toContain('alter extension btree_gist set schema extensions');
    expect(migration).toContain('alter extension pgcrypto set schema extensions');
    expect(migration).toContain('extensions.digest(');
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain('public, extensions, auth, pg_temp');
  });
});
