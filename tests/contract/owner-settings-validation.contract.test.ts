import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261221205800_validate_owner_settings_json.sql'),
  'utf8',
);

describe('owner settings validation', () => {
  it('validates day hours and break intervals before time casts can reach slot queries', () => {
    expect(migration).toContain("item.key not in ('mon','tue','wed','thu','fri','sat','sun')");
    expect(migration).toContain("v_open !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'");
    expect(migration).toContain('public.owner_valid_breaks(p_breaks jsonb, p_hours jsonb)');
    expect(migration).toContain(
      'perform public.owner_validate_schedule_patch(p_schedule, v_hours)',
    );
    expect(migration).toContain('perform public.owner_validate_schedule_patch(p_patch, v_hours)');
  });

  it('validates card, phone, address, and SEO JSON types and bounds', () => {
    expect(migration).toContain('public.owner_valid_cards(p_cards jsonb)');
    expect(migration).toContain("jsonb_typeof(p_patch->'phone') <> 'string'");
    expect(migration).toContain("jsonb_typeof(p_patch->'address') <> 'string'");
    expect(migration).toContain("v_seo := p_patch->'seo'");
  });

  it('keeps SEO in the single-purpose owner config allowlist', () => {
    expect(migration).toMatch(/where e\.key in \([^\n]+,'seo'\)/);
    expect(migration).toContain('public.owner_validate_config_patch(p_patch)');
  });
});
