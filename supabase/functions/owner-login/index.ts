import { jsonLog, withEdgeObservability } from '../_shared/observability.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';

const site = (Deno.env.get('SITE_URL') ?? '').trim();
const allowedOrigins = new Set<string>();
try { if (site) allowedOrigins.add(new URL(site).origin); } catch { /* configured by deployment */ }
try { if (['localhost','127.0.0.1'].includes(new URL(Deno.env.get('SUPABASE_URL') ?? '').hostname)) { allowedOrigins.add('http://localhost:5173'); allowedOrigins.add('http://127.0.0.1:5173'); } } catch { /* production allows only SITE_URL */ }
const corsFor = (req: Request) => {
  const origin = req.headers.get('origin') ?? '';
  return allowedOrigins.has(origin) ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {};
};
const json = (req: Request, body: unknown, status = 200) => {
  return new Response(JSON.stringify(body), { status, headers: { ...corsFor(req), 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json' } });
};
// IP клиента. Запросы приходят с серверов Vercel, поэтому cf-connecting-ip там общий для всех. Реальный IP (x-real-ip) принимаем только вместе с секретом прокси.
const PROXY_SECRET = Deno.env.get('PLATFORM_PROXY_SECRET') ?? '';
const safeEqual = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const viaProxy = (r: Request) => PROXY_SECRET.length >= 16 && safeEqual(r.headers.get('x-proxy-secret') ?? '', PROXY_SECRET);
const ipOf = (r: Request) => (viaProxy(r) ? r.headers.get('x-real-ip')?.trim() : '') || r.headers.get('cf-connecting-ip')?.trim() || '';
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, '0')).join('');

Deno.serve(withEdgeObservability('owner-login', async (req, { requestId }) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: { ...corsFor(req), 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' } });
  if (req.method !== 'POST') return json(req, { error: 'method_not_allowed' }, 405);
  const origin = req.headers.get('origin');
  if (origin && !allowedOrigins.has(origin)) return json(req, { error: 'forbidden' }, 403);
  const p = await req.json().catch(() => null) as Record<string, unknown> | null;
  const email = typeof p?.email === 'string' ? p.email.trim().toLowerCase().slice(0, 254) : '';
  const password = typeof p?.password === 'string' ? p.password : '';
  const slug = typeof p?.slug === 'string' ? p.slug.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 1 || password.length > 1024 || !/^[a-z0-9-]{2,40}$/.test(slug)) return json(req, { error: 'bad_request' }, 400);
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !anon || !service) return json(req, { error: 'temporarily_unavailable' }, 503);
  const admin = createClient(url, service);
  const ip = ipOf(req);
  const [ipHash, emailHash] = await Promise.all([ip ? sha(ip) : Promise.resolve(''), sha(email)]);
  const log = (reason: string) => jsonLog('warn', { function: 'owner-login', request_id: requestId, event: 'login_rejected', reason });
  // A broad IP limit protects Auth from floods. Never lock an account before checking its password.
  // Missing IPs must not share a single global bucket.
  if (ipHash) {
    const ipAllowed = await admin.rpc('public_rate_allowed', { p_scope: 'admin_login', p_key: `ip:${ipHash}`, p_limit: 120, p_window: 900 });
    if (ipAllowed.error) return json(req, { error: 'temporarily_unavailable' }, 503);
    if (ipAllowed.data !== true) { log('ip_limit'); return json(req, { error: 'rate_limited' }, 429); }
  }
  const auth = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session || !data.user) {
    if (error?.status === 429) { log('auth_rate_limit'); return json(req, { error: 'rate_limited' }, 429); }
    if (!error || (error.status !== 400 && error.status !== 401 && error.status !== 403)) {
      log('auth_unavailable'); return json(req, { error: 'temporarily_unavailable' }, 503);
    }
    const [ipHit,emailHit]=await Promise.all([
      ipHash ? admin.rpc('consume_public_rate',{p_scope:'admin_login',p_key:`ip:${ipHash}`,p_limit:120,p_window:900}) : Promise.resolve({ error: null, data: true }),
      admin.rpc('consume_public_rate',{p_scope:'admin_login',p_key:`email:${emailHash}`,p_limit:10,p_window:3600}),
    ]);
    if(ipHit.error||emailHit.error)return json(req,{error:'temporarily_unavailable'},503);
    if(ipHit.data!==true||emailHit.data!==true){log('failed_attempt_limit');return json(req,{error:'rate_limited'},429);}
    log('bad_credentials');
    return json(req, { error: 'bad_credentials' }, 401);
  }
  // Вход привязан к организации: сессия выдаётся только участнику именно этой организации.
  const { data: memberships, error: memberError } = await admin.from('tenant_members').select('role,tenants!inner(slug,config)').eq('user_id', data.user.id);
  if (memberError) return json(req, { error: 'temporarily_unavailable' }, 503);
  type Row = { role: string; tenants: { slug: string; config: { name?: string } | null } };
  const rows = (memberships ?? []) as unknown as Row[];
  if (!rows.some((m) => m.tenants.slug === slug)) {
    // Пароль верный, но к этой организации доступа нет: сессию не выдаём и гасим её.
    await admin.auth.admin.signOut(data.session.access_token, 'local').catch(() => undefined);
    // Показываем только организации самого пользователя (он только что подтвердил личность паролем).
    return json(req, { error: 'wrong_organization', organizations: rows.slice(0, 5).map((m) => ({ slug: m.tenants.slug, name: m.tenants.config?.name ?? m.tenants.slug })) }, 403);
  }
  return json(req, { session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token } });
}));
