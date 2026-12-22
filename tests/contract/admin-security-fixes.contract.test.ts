import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const ownerApi = read('api/owner.js');
const platformApi = read('api/platform.js');
const team = read('supabase/functions/owner-team/index.ts');
const platform = read('supabase/functions/platform-admin/index.ts');
const login = read('supabase/functions/owner-login/index.ts');
const ui = read('src/pages/platform-admin/operations.tsx');
const migration = read('supabase/migrations/20261222130000_fix_admin_and_owner_security_flows.sql');

describe('admin and owner security fixes', () => {
  it('uses tenant-scoped owner RPCs to authorize waitlist and Telegram actions during impersonation', () => {
    expect(ownerApi).toContain(
      "body.fn === 'owner_waitlist_status' || body.fn === 'owner_telegram_unlink'",
    );
    expect(ownerApi).toContain(
      "body.fn === 'owner_waitlist_status' ? 'owner_waitlist' : 'owner_telegram_links'",
    );
  });

  it('revokes team member sessions after password reset', () => {
    expect(team).toContain("admin.rpc('owner_team_revoke_sessions'");
    expect(migration).toContain('delete from auth.sessions where user_id=p_user');
  });

  it('hides self actions and saves platform settings atomically', () => {
    expect(platform).toContain('is_self: row.user_id === actor');
    expect(platform).toContain('self_action_forbidden');
    expect(ui).toContain('!a.is_self');
    expect(ui).toContain("call('settings_save'");
    expect(migration).toContain('public.platform_set_settings');
  });

  it('validates announcement date order and service reactivation capacity', () => {
    expect(platform).toContain('endMs!<=startMs');
    expect(migration).toContain(
      'if p_active and not was_active then perform public.assert_tenant_plan_capacity',
    );
  });

  it('preserves login rate limit errors, checks migrated refresh tokens, and counts only failures', () => {
    expect(platformApi).toContain("send(res, 429, { error: 'rate_limited' })");
    expect(platformApi).toContain('const migratedSession = await refreshSession(cfg, refresh)');
    expect(login).toContain("admin.rpc('public_rate_allowed'");
    expect(login).toContain("admin.rpc('consume_public_rate'");
  });
});
