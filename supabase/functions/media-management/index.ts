import { withEdgeObservability } from '../_shared/observability.ts';
import { safeEqual } from '../_shared/webhook_guard.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';

const siteOrigin = (() => { try { return new URL(Deno.env.get('SITE_URL') ?? '').origin; } catch { return ''; } })();
const headers = { ...(siteOrigin ? { 'Access-Control-Allow-Origin': siteOrigin } : {}), 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uploadPath = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/i;

type ImgKind = { contentType: 'image/jpeg' | 'image/png' | 'image/webp'; ext: 'jpg' | 'png' | 'webp' };
function detect(bytes: Uint8Array): ImgKind | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { contentType: 'image/jpeg', ext: 'jpg' };
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { contentType: 'image/png', ext: 'png' };
  if (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return { contentType: 'image/webp', ext: 'webp' };
  return null;
}

/**
 * Keep the original bytes on upload. Resize/WebP negotiation is done on delivery
 * by Supabase Storage render URLs (see src/lib/media.ts), so the Edge function
 * does not need native image libraries that are unavailable in Deno Deploy.
 */
function prepareUpload(bytes: Uint8Array, kind: ImgKind): { bytes: Uint8Array; contentType: string; ext: string } {
  return { bytes, contentType: kind.contentType, ext: kind.ext };
}

Deno.serve(withEdgeObservability('media-management', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const cronSecret = Deno.env.get('CRON_SECRET') ?? '';
  const cronHeader = req.headers.get('x-cron-secret');
  if (cronHeader !== null) {
    if (cronSecret.length < 16 || !safeEqual(cronHeader, cronSecret)) return json({ error: 'forbidden' }, 403);
    const url = Deno.env.get('SUPABASE_URL') ?? '', service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!url || !service) return json({ error: 'temporarily_unavailable' }, 503);
    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await admin.rpc('media_gc_candidates', { p_limit: 100 });
    if (error) return json({ error: 'cleanup_failed' }, 503);
    let removed = 0;
    for (const item of data ?? []) {
      if (!uploadPath.test(item.path) || !item.path.startsWith(item.tenant_id + '/')) continue;
      const reference = await admin.rpc('media_is_referenced', { p_tenant: item.tenant_id, p_path: item.path });
      if (reference.error || reference.data !== false) continue;
      const result = await admin.storage.from('tenant-media').remove([item.path]);
      if (result.error) continue;
      const deleted = await admin.from('media_uploads').delete().eq('path', item.path);
      if (!deleted.error) removed++;
    }
    return json({ ok: true, removed });
  }
  const origin = req.headers.get('origin'); if (origin && origin !== siteOrigin) return json({ error: 'forbidden' }, 403);
  const auth = req.headers.get('authorization') ?? ''; const token = auth.replace(/^Bearer\s+/i, ''); if (!token) return json({ error: 'unauthorized' }, 401);
  const url = Deno.env.get('SUPABASE_URL') ?? '', anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '', service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !anon || !service) return json({ error: 'temporarily_unavailable' }, 503);
  const caller = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } }); const { data: { user }, error: userError } = await caller.auth.getUser(token);
  if (userError || !user) return json({ error: 'unauthorized' }, 401);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } }); const form = await req.formData().catch(() => null);
  if (!form) return json({ error: 'bad_request' }, 400);
  const action = String(form.get('action') ?? ''); const tenantId = String(form.get('tenant_id') ?? '');
  if (!uuid.test(tenantId)) return json({ error: 'bad_request' }, 400);
  const { data: member, error: memberError } = await admin.from('tenant_members').select('tenant_id').eq('tenant_id', tenantId).eq('user_id', user.id).eq('role', 'owner').maybeSingle();
  if (memberError || !member) return json({ error: 'forbidden' }, 403);
  if (action === 'upload') {
    const file = form.get('file'); if (!(file instanceof File) || file.size < 12 || file.size > 5 * 1024 * 1024) return json({ error: 'bad_file_size' }, 400);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = detect(bytes);
    if (!kind) return json({ error: 'bad_file_type' }, 415);
    const optimized = prepareUpload(bytes, kind);
    const path = `${tenantId}/${crypto.randomUUID()}.${optimized.ext}`;
    const { error } = await admin.storage.from('tenant-media').upload(path, optimized.bytes, { contentType: optimized.contentType, cacheControl: '31536000', upsert: false });
    if (error) return json({ error: 'upload_failed' }, 400);
    const tracked = await admin.from('media_uploads').insert({ path, tenant_id: tenantId });
    if (tracked.error) {
      await admin.storage.from('tenant-media').remove([path]);
      return json({ error: 'upload_failed' }, 503);
    }
    return json({ ok: true, url: admin.storage.from('tenant-media').getPublicUrl(path).data.publicUrl });
  }
  if (action === 'remove') {
    const path = String(form.get('path') ?? '');
    if (!uploadPath.test(path) || !path.startsWith(`${tenantId}/`)) return json({ error: 'bad_request' }, 400);
    const reference = await admin.rpc('media_is_referenced', { p_tenant: tenantId, p_path: path });
    if (reference.error) return json({ error: 'remove_failed' }, 503);
    if (reference.data) return json({ ok: true, retained: true });
    const { error } = await admin.storage.from('tenant-media').remove([path]);
    if (error) return json({ error: 'remove_failed' }, 400);
    await admin.from('media_uploads').delete().eq('path', path).eq('tenant_id', tenantId);
    return json({ ok: true });
  }
  return json({ error: 'bad_request' }, 400);
}));
