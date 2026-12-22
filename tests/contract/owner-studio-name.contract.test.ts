import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ui = readFileSync(resolve(process.cwd(), 'src/pages/owner/settings.tsx'), 'utf8');
const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261222140000_owner_studio_name_setting.sql'),
  'utf8',
);

describe('owner studio name setting', () => {
  it('shows and saves the displayed studio name in owner settings', () => {
    expect(ui).toContain('Название студии');
    expect(ui).toContain('short_name: f.name.trim()');
    expect(ui).toContain('name: f.name.trim()');
  });

  it('validates and persists both studio name config keys through owner settings RPCs', () => {
    expect(migration).toContain("char_length(btrim(p_patch->>'name')) not between 2 and 100");
    expect(migration).toContain("char_length(btrim(p_patch->>'short_name')) not between 2 and 100");
    expect(migration.match(/'name','short_name'/g)).toHaveLength(2);
    expect(migration).toContain('perform public.owner_validate_studio_name(p_config)');
    expect(migration).toContain('perform public.owner_validate_studio_name(p_patch)');
  });
});
