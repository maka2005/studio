import { createClient } from 'npm:@supabase/supabase-js@2';
import { withEdgeObservability } from '../_shared/observability.ts';
import { readTextBody, redact, WebhookError } from '../_shared/webhook_guard.ts';

// Единственная точка входа админки платформы. Правила:
//  - JWT проверяется на сервере (auth.getUser), затем наличие user_id в platform_admins;
//  - SUPABASE_SERVICE_ROLE_KEY используется только здесь, в браузер не попадает;
//  - если PLATFORM_REQUIRE_MFA=true, токен обязан иметь aal2 (TOTP подтверждён);
//  - критичные операции требуют idempotency_key, повтор возвращает прежний результат.

const site = (Deno.env.get('SITE_URL') ?? '').trim();
const allowed = new Set<string>();
try { if (site) allowed.add(new URL(site).origin); } catch { /* configured by deployment */ }
try { if (['localhost', '127.0.0.1'].includes(new URL(Deno.env.get('SUPABASE_URL') ?? '').hostname)) { allowed.add('http://localhost:5173'); allowed.add('http://127.0.0.1:5173'); } } catch { /* prod: SITE_URL only */ }
const corsFor = (req: Request) => {
  const origin = req.headers.get('origin') ?? '';
  return allowed.has(origin) ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : { 'Vary': 'Origin' };
};
const makeJson = (req: Request, requestId: string) => (body: unknown, status = 200) => new Response(JSON.stringify(typeof body === 'object' && body && 'error' in (body as any) ? { request_id: requestId, ...(body as any) } : body), {
  status,
  headers: { ...corsFor(req), 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-request-id', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json', 'x-request-id': requestId },
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[A-Za-z0-9._:-]{8,128}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown, max = 200) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});

const FUNNEL_EVENTS = new Set(['demo_start','lead_submit','connect','payment_request','payment_confirm','first_booking']);
const attributionOf = (v: unknown) => {
  const a = obj(v);
  return {
    source: str(a.source, 40) || 'direct',
    medium: str(a.medium, 80),
    campaign: str(a.campaign, 120),
    content: str(a.content, 120),
    term: str(a.term, 120),
  };
};

const CYR: Record<string, string> = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'h',ц:'ts',ч:'ch',ш:'sh',щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',қ:'k',ғ:'g',ң:'n',ө:'o',ү:'u',ұ:'u',һ:'h',ә:'a',і:'i' };
const slugBase = (name: string) => {
  const s = [...name.toLowerCase()].map((c) => CYR[c] ?? c).join('').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28).replace(/-+$/g, '');
  return s.length >= 2 ? s : 'renvio';
};
const sha256Hex = async (v: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))).map((x) => x.toString(16).padStart(2, '0')).join('');
const PRIVACY_VERSION = '2026-11-15';

const aalOf = (token: string): string => {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return String(payload.aal ?? 'aal1');
  } catch { return 'aal1'; }
};

const ERROR_STATUS: Record<string, number> = {
  forbidden: 403, not_found: 404, slug_taken: 409, subscription_exists: 409, idempotency_conflict: 409,
  bad_status: 409, no_paid_payment: 409, unlimited_subscription: 409, bad_request:400,
  bad_amount:400, bad_period:400, bad_method:400, bad_received_at:400, bad_note:400,
  plan_limit_employees: 409, plan_limit_services: 409, plan_limit_bookings_per_month: 409, trial_already_used:409,
};
const KNOWN = [
  'forbidden', 'not_found', 'slug_taken', 'bad_slug', 'bad_name', 'bad_timezone', 'owner_missing', 'plan_not_found', 'bad_duration',
  'bad_dates', 'bad_status', 'bad_action', 'bad_setting', 'bad_value', 'reason_required', 'subscription_exists', 'idempotency_conflict',
  'bad_amount','bad_period','bad_method','bad_received_at','bad_note',
  'no_paid_payment', 'unlimited_subscription', 'bad_limits', 'bad_features',
  'plan_limit_employees', 'plan_limit_services', 'plan_limit_bookings_per_month','trial_already_used','trial_identity_required','consent_required',
];

async function findUserByEmail(admin: ReturnType<typeof createClient>, email: string) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const { data, error } = await admin.rpc('platform_find_auth_user_by_email', { p_email: normalized });
  if (!error) {
    const row = Array.isArray(data) ? data[0] : data;
    if (row?.id) return { id: String(row.id), email: String(row.email ?? normalized) };
    if (data === null || (Array.isArray(data) && data.length === 0)) return null;
  } else {
    console.warn('platform_find_auth_user_by_email rpc failed, falling back to admin lookup:', redact(error.message));
  }
  // Fallback for environments where the RPC migration is not applied yet.
  for (let page = 1; page <= 20; page++) {
    const listed = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (listed.error) throw listed.error;
    const hit = listed.data.users.find((u) => u.email?.toLowerCase() === normalized);
    if (hit) return { id: hit.id, email: hit.email ?? normalized };
    if (listed.data.users.length < 1000) break;
  }
  return null;
}


const ACCEPTED = { ok: true, mode: 'accepted' };
// Название типа бизнеса из формы → стабильный код для config.business_type. Словарь продублирован в src/lib/businessTypes.ts.
const BUSINESS_TYPE_CODES: Record<string, string> = { 'сто / автосервис': 'autoservice', 'детейлинг-студия': 'detailing', 'автомойка': 'carwash', 'шиномонтаж': 'tires', 'барбершоп': 'barbershop', 'салон красоты': 'beauty', 'другое': 'other' };
const businessTypeCode = (label: string): string => {
  const v = label.trim().toLowerCase();
  return BUSINESS_TYPE_CODES[v] ?? (Object.values(BUSINESS_TYPE_CODES).includes(v) ? v : 'other');
};

// Срок пробного периода хранится в platform_settings.trial_days (меняется в админке). Это единственный источник правды для сайта и для подписок.
async function getTrialDays(admin: ReturnType<typeof createClient>): Promise<number> {
  const { data, error } = await admin.from('platform_settings').select('value').eq('key', 'trial_days').maybeSingle();
  const n = Number((data as { value?: unknown } | null)?.value);
  return !error && Number.isInteger(n) && n >= 1 && n <= 60 ? n : 14;
}

// Ранний доступ: пока приём оплат выключен, админка не создаёт/не подтверждает платежи
// и не выставляет внутренние документы даже в обход скрытых форм интерфейса.
async function billingEnabled(admin: ReturnType<typeof createClient>): Promise<boolean> {
  const { data, error } = await admin.from('platform_settings').select('value').eq('key', 'billing_enabled').maybeSingle();
  if (error) throw error;
  return (data as { value?: unknown } | null)?.value === true;
}

// Источник IP для публичных форм. x-client-ip принимается только от нашего прокси (общий секрет), иначе берём IP, который выставляет сам шлюз Supabase.
const PROXY_SECRET = Deno.env.get('PLATFORM_PROXY_SECRET') ?? '';
const safeEqual = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const viaProxy = (req: Request) => PROXY_SECRET.length >= 16 && safeEqual(req.headers.get('x-proxy-secret') ?? '', PROXY_SECRET);
const clientIp = (req: Request) => (viaProxy(req) ? req.headers.get('x-client-ip')?.trim() : '') || req.headers.get('cf-connecting-ip')?.trim() || 'unknown';
let turnstileWarned = false;

async function turnstileOk(token: string, ip: string): Promise<boolean> {
  const secret = Deno.env.get('TURNSTILE_SECRET_KEY') ?? '';
  if (!secret) {
    if (Deno.env.get('TURNSTILE_REQUIRED') === 'true') return false;
    if (!turnstileWarned) {
      console.warn(JSON.stringify({ level: 'warn', event: 'turnstile_not_configured', detail: 'captcha check is disabled; set TURNSTILE_SECRET_KEY or TURNSTILE_REQUIRED' }));
      turnstileWarned = true;
    }
    return true;
  }
  if (!token || token.length > 2048) return false;
  const form = new URLSearchParams({ secret, response: token });
  if (ip && ip !== 'unknown') form.set('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form, signal: AbortSignal.timeout(5000) });
    const j = await r.json().catch(() => ({}));
    return j?.success === true;
  } catch { return false; }
}


// Гарантия: владелец записан в tenant_members сразу при создании организации (на случай сбоя/расхождения в RPC).
async function ensureOwnerMembership(admin: ReturnType<typeof createClient>, tenantId: string, userId: string): Promise<boolean> {
  const { data } = await admin.from('tenant_members').select('user_id').eq('tenant_id', tenantId).eq('user_id', userId).eq('role', 'owner').maybeSingle();
  if (data) return true;
  const { error } = await admin.from('tenant_members').upsert({ tenant_id: tenantId, user_id: userId, role: 'owner' }, { onConflict: 'tenant_id,user_id' });
  if (error) { console.error('ensure owner membership failed:', redact(error.message)); return false; }
  return true;
}

Deno.serve(withEdgeObservability('platform-admin', async (req, { requestId }) => {
  const json = makeJson(req, requestId);
  if (req.method === 'OPTIONS') return json({ ok: true });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const origin = req.headers.get('origin');
  if (origin && !allowed.has(origin)) return json({ error: 'forbidden' }, 403);

  const url = Deno.env.get('SUPABASE_URL') ?? '', anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '', service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !anon || !service) return json({ error: 'temporarily_unavailable' }, 503);
  let parsedBody: unknown = null;
  try {
    parsedBody = JSON.parse(await readTextBody(req, 64 * 1024));
  } catch (error) {
    if (error instanceof WebhookError) return json({ error: error.message }, error.status);
    return json({ error: 'bad_request' }, 400);
  }
  const body = obj(parsedBody);
  const action = str(body.action, 40);
  if (!action) return json({ error: 'bad_request' }, 400);

  // Публичные события воронки (только клиентские шаги: демо и отправка формы).
  // Платежи и первую запись пишут SQL-триггеры, их с клиента принимать нельзя.
  if (action === 'public_event') {
    if (PROXY_SECRET && !viaProxy(req)) return json({ error: 'forbidden' }, 403);
    const ev = obj(body.event), name = str(ev.name, 40);
    if (!FUNNEL_EVENTS.has(name) || ['payment_request','payment_confirm','first_booking'].includes(name))
      return json({ error: 'bad_request' }, 400);
    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const ipKey = await sha256Hex(clientIp(req));
    const limit = await admin.rpc('consume_platform_rate', { p_scope: 'platform_lead', p_key: `event:${ipKey}`, p_limit: 60, p_window: 3600 });
    if (limit.error) return json({ error: 'temporarily_unavailable' }, 503);
    if (limit.data !== true) return json({ ok: true });
    const session = str(ev.sessionId, 80) || 'unknown';
    const props: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(obj(ev.props)).slice(0, 10)) {
      if (!/^[a-z_]{1,30}$/.test(k)) continue;
      if (typeof v === 'string') props[k] = str(v, 120);
      else if (typeof v === 'number' || typeof v === 'boolean') props[k] = v;
    }
    const idem = `evt:${session}:${name}:${(await sha256Hex(JSON.stringify(props))).slice(0, 16)}:${Math.floor(Date.now() / 60000)}`;
    const { error } = await admin.rpc('platform_track_event', {
      p_name: name, p_session: session, p_lead: null, p_tenant: null,
      p_attribution: attributionOf(ev.attribution), p_props: props, p_idempotency: idem,
    });
    if (error) { console.error('public funnel event failed:', redact(error.message)); return json({ error: 'temporarily_unavailable' }, 503); }
    return json({ ok: true });
  }

  if (action === 'public_lead_submit' || action === 'public_demo_start' || action === 'public_connect_start') {
    const demo = action === 'public_demo_start';
    const connect = action === 'public_connect_start';
    const instant = demo || connect; // организация создаётся сразу, без участия менеджера
    // Если секрет прокси задан, публичные формы принимаются только через /api/platform: прямые вызовы с публичным anon-ключом отклоняются.
    if (PROXY_SECRET && !viaProxy(req)) return json({ error: 'forbidden' }, 403);
    const pre = obj(body.lead);
    // Не сообщаем об успехе, если антибот отклонил форму: иначе человек решит, что заявка сохранена.
    if (str(pre.hp, 200) !== '' || (typeof pre.elapsedMs === 'number' && pre.elapsedMs < 1500)) return json({ error: 'submission_rejected' }, 400);
    const source = clientIp(req);
    const ipKey = await sha256Hex(source);
    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const limit = await admin.rpc('consume_platform_rate', { p_scope: 'platform_lead', p_key: `${demo ? 'demo:' : connect ? 'connect:' : ''}ip:${ipKey}`, p_limit: instant ? 3 : 5, p_window: 3600 });
    if (limit.error) return json({ error: 'temporarily_unavailable' }, 503);
    if (limit.data !== true) return json({ error: 'rate_limited' }, 429);
    if (!(await turnstileOk(str(pre.turnstileToken, 2048), source))) return json({ error: 'captcha_failed' }, 400);
    const lead = obj(body.lead), businessName = str(lead.businessName, 120), ownerName = str(lead.ownerName, 120), ownerEmail = str(lead.ownerEmail, 254).toLowerCase(), phone = str(lead.phone, 32), businessType = str(lead.businessType, 80);
    const plan = str(lead.plan, 40), comment = str(lead.comment, 2000);
    const requestType = demo ? 'demo' : connect ? 'connect' : (lead.requestType === 'demo' ? 'demo' : 'connect');
    if (businessName.length < 2 || ownerName.length < 2 || !EMAIL.test(ownerEmail) || phone.replace(/\D/g, '').length < 10 || businessType.length < 2) return json({ error: 'bad_request' }, 400);
    if (lead.consent !== true) return json({ error: 'consent_required' }, 400);
    const attr = attributionOf(lead.attribution);
    const session = str(lead.sessionId, 80);
    const row = { business_name: businessName, owner_name: ownerName, owner_email: ownerEmail, phone, business_type: businessType, request_type: requestType, plan, comment, consent_at: new Date().toISOString(), consent_version: PRIVACY_VERSION, attribution: attr, funnel_session_id: session };

    const trackLead = async (id: string, tenant: string | null, eventName: 'lead_submit' | 'connect') => {
      const { error } = await admin.rpc('platform_track_event', {
        p_name: eventName, p_session: session, p_lead: id, p_tenant: tenant,
        p_attribution: attr, p_props: { request_type: requestType, plan, mode: connect ? 'connect' : demo ? 'demo' : 'lead' },
        p_idempotency: `${eventName}:${id}`,
      });
      if (error) console.error('funnel lead event failed:', redact(error.message));
    };

    if (!instant) {
      const { data: inserted, error } = await admin.from('platform_business_leads').insert(row).select('id').maybeSingle();
      if (error) { console.error('public lead save failed:', redact(error.message)); return json({ error: 'temporarily_unavailable' }, 503); }
      if (inserted?.id) await trackLead(String(inserted.id), null, 'lead_submit');
      return json({ ok: true, mode: 'lead' });
    }

    // Подключение: тариф обязателен и берётся из базы (цена не приходит от клиента).
    const TRIAL_DAYS_CONNECT = await getTrialDays(admin);
    let chosen: { code: string; name: string; price_kzt: number; period_months: number } | null = null;
    if (connect) {
      const { data: planRow } = await admin.from('plans').select('code,name,price_kzt,period_months').eq('code', plan.toUpperCase()).eq('is_active', true).neq('code', 'LEGACY').maybeSingle();
      if (!planRow) return json({ error: 'bad_request' }, 400);
      chosen = planRow as typeof chosen;
    }
    const fmtKzt = (n: number) => `${n.toLocaleString('ru-RU')} ₸`;

    // Демо и подключение: организация создаётся сразу. Если почта уже зарегистрирована, организацию к чужому аккаунту не привязываем — сохраняем обычную заявку.
    const existing = await findUserByEmail(admin, ownerEmail);
    if (existing) {
      const { data: inserted, error } = await admin.from('platform_business_leads').insert(row).select('id').maybeSingle();
      if (error) { console.error('demo lead save failed:', redact(error.message)); return json({ error: 'temporarily_unavailable' }, 503); }
      if (inserted?.id) await trackLead(String(inserted.id), null, 'lead_submit');
      // Не раскрываем публичной формой, существует ли аккаунт. При этом заявка сохранена для команды.
      return json({ ok: true, mode: 'lead' });
    }
    const emailRate = await admin.rpc('consume_platform_rate', { p_scope: 'platform_lead', p_key: `${connect ? 'connect' : 'demo'}:email:${await sha256Hex(ownerEmail)}`, p_limit: 2, p_window: 86400 });
    if (emailRate.error) return json({ error: 'temporarily_unavailable' }, 503);
    if (emailRate.data !== true) {
      const { data: inserted, error } = await admin.from('platform_business_leads').insert({
        ...row,
        comment: `${comment ? `${comment}\n\n` : ''}Автосоздание приостановлено: достигнут дневной лимит выдачи доступа. Требуется обработка командой.`.slice(0, 2000),
      }).select('id').maybeSingle();
      if (error) { console.error('email-limited lead save failed:', redact(error.message)); return json({ error: 'temporarily_unavailable' }, 503); }
      if (inserted?.id) await trackLead(String(inserted.id), null, 'lead_submit');
      return json({ ok: true, mode: 'lead' });
    }

    const planCode = chosen ? chosen.code : (plan.toUpperCase() === 'PRO' ? 'PRO' : 'START');
    const created = await admin.auth.admin.createUser({ email: ownerEmail, email_confirm: true, user_metadata: { full_name: ownerName } });
    if (created.error || !created.data.user) { console.error('demo owner create failed:', created.error?.message); return json({ error: 'temporarily_unavailable' }, 502); }
    const owner = created.data.user;
    const typeCode = businessTypeCode(businessType);
    const base = slugBase(businessName);
    let result: { tenant_id?: string; slug?: string } | null = null;
    let failure = '';
    for (let attempt = 0; attempt < 6 && !result; attempt++) {
      const suffix = attempt === 0 ? '' : `-${crypto.randomUUID().replace(/-/g, '').slice(0, 4)}`;
      const slug = `${base.slice(0, 40 - suffix.length)}${suffix}`;
      const { data, error } = await admin.rpc('platform_create_tenant_system', {
        p_key: `${connect ? 'connect' : 'demo'}:${(await sha256Hex(ownerEmail)).slice(0, 32)}:${attempt}`,
        p: { name: businessName, slug, owner_user_id: owner.id, owner_email: ownerEmail, owner_name: ownerName, phone, business_type: typeCode, plan_code: planCode, trial: true, services: [] },
      });
      if (!error) { result = data as { tenant_id?: string; slug?: string }; break; }
      if (error.message?.includes('slug_taken')) continue;
      failure = KNOWN.find((k) => error.message?.includes(k)) ?? 'operation_failed';
      console.error('demo create failed:', redact(error.message));
      break;
    }
    if (!result?.tenant_id || !result.slug) {
      await admin.auth.admin.deleteUser(owner.id).catch(() => undefined);
      if (failure === 'trial_already_used') {
        // Пробный период для этой почты/телефона уже использован — сохраняем заявку, менеджер подключит вручную.
        await admin.from('platform_business_leads').insert({ ...row, comment: `${connect ? `Самостоятельное подключение: тариф ${chosen?.name}, к оплате ${chosen ? fmtKzt(chosen.price_kzt) : ''}. ` : 'Демо: '}пробный период уже использован. ${comment}`.trim().slice(0, 2000) });
        return json(ACCEPTED);
      }
      return json({ error: failure ? 'operation_failed' : 'slug_taken' }, 500);
    }
    // Новые не-авто организации сразу получают нейтральные умолчания — без миграции БД.
    if (!['autoservice', 'detailing', 'carwash', 'tires'].includes(typeCode)) {
      const { data: createdTenant } = await admin.from('tenants').select('config').eq('id', result.tenant_id).maybeSingle();
      const config = obj(createdTenant?.config);
      const resources = config.resources;
      const defaultResourceName = typeCode === 'barbershop' ? 'Мастер 1' : 'Специалист 1';
      const nextConfig = {
        ...config,
        short_name: typeof config.short_name === 'string' && config.short_name !== 'Автосервис' ? config.short_name : 'Сервис',
        resources: Array.isArray(resources) && resources.length === 1 && resources[0] === 'Пост 1'
          ? [defaultResourceName]
          : resources,
      };
      const { error: configError } = await admin.from('tenants').update({ config: nextConfig }).eq('id', result.tenant_id);
      if (configError) console.warn('non-auto config adapt failed:', redact(configError.message));
      const { error: resourceError } = await admin
        .from('resources')
        .update({ name: defaultResourceName })
        .eq('tenant_id', result.tenant_id)
        .eq('name', 'Пост 1');
      if (resourceError) console.warn('non-auto resource adapt failed:', redact(resourceError.message));
    }
    if (!(await ensureOwnerMembership(admin, result.tenant_id, owner.id))) return json({ error: 'operation_failed' }, 500);
    const anonClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
    const invite = site ? await anonClient.auth.resetPasswordForEmail(ownerEmail, { redirectTo: `${site.replace(/\/$/, '')}/s/${result.slug}/owner` }) : { error: new Error('no_site') };
    if (invite.error) console.error('demo invite failed:', redact(invite.error.message));
    let trialEndsAt: string | null = null;
    if (connect && (result as { subscription_id?: string }).subscription_id) {
      const { data: sub } = await admin.from('subscriptions').select('ends_at').eq('id', (result as { subscription_id?: string }).subscription_id).maybeSingle();
      trialEndsAt = (sub as { ends_at?: string } | null)?.ends_at ?? null;
    }
    if (connect && !trialEndsAt) trialEndsAt = new Date(Date.now() + TRIAL_DAYS_CONNECT * 86400_000).toISOString();
    const leadRow = connect && chosen
      ? { ...row, status: 'new', tenant_id: result.tenant_id, tenant_slug: result.slug,
          comment: `Самостоятельное подключение. Тариф ${chosen.name}, пробный период ${TRIAL_DAYS_CONNECT} дн. до ${trialEndsAt?.slice(0, 10)}. К оплате после пробного периода: ${fmtKzt(chosen.price_kzt)} за ${chosen.period_months} мес. Связаться для оплаты. ${comment}`.trim().slice(0, 2000) }
      : { ...row, status: 'demo', tenant_id: result.tenant_id, tenant_slug: result.slug };
    const { data: insertedLead, error: leadError } = await admin.from('platform_business_leads').insert(leadRow).select('id').maybeSingle();
    if (leadError) { console.error('demo lead record failed:', redact(leadError.message)); return json({ error: 'lead_record_failed', slug: result.slug, mode: connect ? 'connect' : 'demo', invite_sent: !invite.error }, 500); }
    if (insertedLead?.id) {
      await trackLead(String(insertedLead.id), result.tenant_id ?? null, 'lead_submit');
      // Демо и так считается клиентским demo_start; connect — только реальное подключение сервиса.
      if (connect) await trackLead(String(insertedLead.id), result.tenant_id ?? null, 'connect');
    }
    await admin.rpc('platform_log', { p_actor: null, p_action: connect ? 'connect.self_signup' : 'demo.self_signup', p_tenant: result.tenant_id, p_payload: { slug: result.slug, plan: planCode, owner_email: ownerEmail } });
    return json({ ok: true, mode: connect ? 'connect' : 'demo', slug: result.slug, invite_sent: !invite.error,
      ...(connect && chosen ? { plan_name: chosen.name, price_kzt: chosen.price_kzt, period_months: chosen.period_months, trial_days: TRIAL_DAYS_CONNECT, trial_ends_at: trialEndsAt } : {}) });
  }

  if (action === 'public_plans') {
    const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error}=await admin.from('plans').select('code,name,description,price_kzt,period_months,limits').eq('is_active',true).neq('code','LEGACY').order('sort_order',{ascending:true});
    if(error){console.error('public plans failed:',redact(error.message));return json({error:'temporarily_unavailable'},503)}
    return json({data:data??[],trial_days:await getTrialDays(admin)});
  }

  if (action === 'public_legal') {
    const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error}=await admin.from('platform_settings').select('value').eq('key','legal').maybeSingle();
    if(error){console.error('public legal failed:',redact(error.message));return json({error:'temporarily_unavailable'},503)}
    const raw=obj((data as {value?:unknown}|null)?.value);
    return json({
      legal:{operator:str(raw.operator,200),bin:str(raw.bin,12),address:str(raw.address,250)},
      contacts:{phone:str(raw.phone,40),whatsapp:str(raw.whatsapp,20),email:str(raw.email,120)},
    });
  }

  // --- 1. аутентификация
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'unauthorized' }, 401);
  const caller = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await caller.auth.getUser(token);
  if (authError || !user) return json({ error: 'unauthorized' }, 401);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

  // --- 2. первоначальная настройка: первый суперадмин (только пока таблица пуста и email совпал)
  if (action === 'bootstrap') {
    const expected = (Deno.env.get('PLATFORM_SUPERADMIN_EMAIL') ?? '').trim().toLowerCase();
    if (!expected || user.email?.toLowerCase() !== expected) return json({ error: 'forbidden' }, 403);
    const { count, error } = await admin.from('platform_admins').select('user_id', { count: 'exact', head: true });
    if (error) return json({ error: 'operation_failed' }, 500);
    if ((count ?? 0) > 0) return json({ error: 'forbidden' }, 403);
    const { error: insertError } = await admin.from('platform_admins').insert({ user_id: user.id, role: 'owner', is_active: true });
    if (insertError) return json({ error: 'operation_failed' }, 500);
    await admin.rpc('platform_log', { p_actor: user.id, p_action: 'platform.bootstrap', p_tenant: null, p_payload: {} });
    return json({ ok: true });
  }

  // Configured platform owner can restore the owner role after a mistaken role change.
  if (action === 'recover_owner') {
    const expected = (Deno.env.get('PLATFORM_SUPERADMIN_EMAIL') ?? '').trim().toLowerCase();
    if (!expected || user.email?.toLowerCase() !== expected) return json({ error: 'forbidden' }, 403);
    const { error } = await admin.from('platform_admins').upsert({ user_id: user.id, role: 'owner', is_active: true });
    if (error) return json({ error: 'operation_failed' }, 500);
    await admin.rpc('platform_log', { p_actor: user.id, p_action: 'admin.owner_recovery', p_tenant: null, p_payload: { email: user.email } });
    return json({ ok: true });
  }

  // --- 3. роль проверяется на сервере по таблице platform_admins
  const { data: adminRow, error: roleError } = await admin.from('platform_admins').select('role,is_active').eq('user_id', user.id).maybeSingle();
  if (roleError) return json({ error: 'temporarily_unavailable' }, 503);
  if (!adminRow?.is_active) return json({ error: 'forbidden' }, 403);
  const role = String(adminRow.role ?? 'owner');
  const mfaNeeded = Deno.env.get('PLATFORM_REQUIRE_MFA') === 'true' && aalOf(token) !== 'aal2';
  if (action === 'whoami') return json({ ok: true, email: user.email, role, aal: aalOf(token), mfa_required: mfaNeeded });
  if (mfaNeeded) return json({ error: 'mfa_required' }, 403);

  const readActions = new Set(['whoami','admin_login_event','dashboard','tenants','tenant','tenant_events','subscriptions','plans','payments','audit','notifications','notification_delivery','notification_bounces','settings','platform_legal_get','funnel_summary','funnel_events','admins','billing_documents']);
  const financeActions = new Set(['whoami','admin_login_event','payments','payment_create','payment_confirm','payment_refund','payment_fail','subscriptions','dashboard','audit','notifications','notification_delivery','notification_bounces','tenants','tenant','tenant_events','plans','billing_documents','billing_document_save','platform_legal_get','funnel_summary','funnel_events']);
  const supportActions = new Set(['whoami','admin_login_event','tenants','tenant','tenant_events','tenant_support','tenant_note_add','tenant_case_create','tenant_case_update','support_tickets','support_ticket_detail','support_ticket_update','business_leads','business_lead_update','funnel_summary','funnel_events','resend_invite','impersonation_start','impersonation_check','impersonation_end','impersonation_log','notifications','notification_delivery','notification_bounces']);
  const allowedByRole = role === 'owner' ? null : role === 'read_only' ? readActions : role === 'finance' ? financeActions : supportActions;
  if (!['owner','support','finance','read_only'].includes(role) || (allowedByRole && !allowedByRole.has(action)))
    return json({ error: 'forbidden' }, 403);

  // --- 4. лимиты запросов
  const actor = user.id;
  const rate = await admin.rpc('consume_platform_rate', { p_scope: 'platform_admin', p_key: `actor:${actor}`, p_limit: 240, p_window: 60 });
  if (rate.error) return json({ error: 'temporarily_unavailable' }, 503);
  if (rate.data !== true) return json({ error: 'rate_limited' }, 429);

  const idem = str(body.idempotency_key, 128);
  const needKey = () => KEY.test(idem);
  const uuidOf = (v: unknown) => { const s = str(v, 40); return UUID.test(s) ? s : null; };

  try {
    if (action === 'payment_create' || action === 'payment_confirm' || action === 'billing_document_save') {
      if (!(await billingEnabled(admin))) return json({ error: 'billing_paused' }, 409);
    }
    if(action==='business_leads'){
      if(!['owner','support'].includes(role))return json({error:'forbidden'},403);
      const status=str(body.status,20),limit=Math.max(1,Math.min(50,Number(body.limit)||25)),offset=Math.max(0,Number(body.offset)||0);
      const search=str(body.search,80).replace(/[,()\\]/g,' ').trim();
      let query=admin.from('platform_business_leads').select('*',{count:'exact'}).order('created_at',{ascending:false}).range(offset,offset+limit-1);
      if(['new','demo','talk','invoice','paid','active','churned','contacted','converted','closed'].includes(status))query=query.eq('status',status);
      if(search)query=query.or(`business_name.ilike.%${search}%,owner_name.ilike.%${search}%,owner_email.ilike.%${search}%,phone.ilike.%${search}%`);
      const {data,error,count}=await query;if(error)throw error;
      return json({data:{rows:data??[],count:count??0,limit,offset}});
    }
    if(action==='business_lead_update'){
      if(!['owner','support'].includes(role))return json({error:'forbidden'},403);
      const id=uuidOf(body.lead_id),status=str(body.status,20);
      if(!id||!['new','demo','talk','invoice','paid','active','churned','contacted','converted','closed'].includes(status))return json({error:'bad_request'},400);
      const tenantId=uuidOf(body.tenant_id),tenantSlug=str(body.tenant_slug,40).toLowerCase();
      const patch:Record<string,unknown>={status,updated_at:new Date().toISOString(),updated_by:actor};
      if(tenantId){patch.tenant_id=tenantId;patch.tenant_slug=/^[a-z0-9-]{2,40}$/.test(tenantSlug)?tenantSlug:''}
      const {error}=await admin.from('platform_business_leads').update(patch).eq('id',id);
      if(error)throw error;
      await admin.rpc('platform_log',{p_actor:actor,p_action:'business_lead.update',p_tenant:null,p_payload:{lead_id:id,status,tenant_id:tenantId||null}});
      return json({data:{ok:true}});
    }
    if (action === 'support_tickets') {
      if (!['owner','support'].includes(role)) return json({error:'forbidden'},403);
      const status=str(body.status,20),category=str(body.category,30),severity=str(body.severity,20),search=str(body.search,100);
      const limit=Math.max(1,Math.min(50,Number(body.limit)||25)),offset=Math.max(0,Number(body.offset)||0);
      const {data,error}=await admin.rpc('platform_support_queue',{p_actor:actor,p_status:['open','in_progress','resolved'].includes(status)?status:null,p_category:['support','billing','technical','access','booking','feature','other'].includes(category)?category:null,p_severity:['low','normal','high','urgent'].includes(severity)?severity:null,p_search:search||null,p_limit:limit,p_offset:offset});
      if(error)throw error;
      return json({data:data??{rows:[],count:0,limit,offset}});
    }
    if (action === 'support_ticket_detail') {
      if (!['owner','support'].includes(role)) return json({error:'forbidden'},403);
      const ticketId=uuidOf(body.ticket_id);if(!ticketId)return json({error:'bad_request'},400);
      const {data:ticket,error}=await admin.rpc('platform_support_ticket_detail',{p_actor:actor,p_ticket:ticketId});
      if(error)throw error;if(!ticket)return json({error:'not_found'},404);
      return json({data:ticket});
    }
    if (action === 'support_ticket_update') {
      if (!['owner','support'].includes(role)) return json({error:'forbidden'},403);
      const ticketId=uuidOf(body.ticket_id),status=str(body.status,20),message=str(body.message,3000);
      if(!ticketId||!['open','in_progress','resolved'].includes(status))return json({error:'bad_request'},400);
      const {data:current,error:currentError}=await admin.from('platform_tenant_cases').select('id,tenant_id,status').eq('id',ticketId).maybeSingle();
      if(currentError)throw currentError;if(!current)return json({error:'not_found'},404);
      const now=new Date().toISOString();
      const {error:updateError}=await admin.from('platform_tenant_cases').update({status,updated_by:actor,updated_by_email:str(user.email,254),updated_at:now}).eq('id',ticketId);
      if(updateError)throw updateError;
      if(message||status!==current.status){
        const {error:eventError}=await admin.from('platform_tenant_case_events').insert({tenant_id:current.tenant_id,case_id:ticketId,event_type:message?'message':'updated',message:message||null,status,actor_id:actor,actor_email:str(user.email,254)});
        if(eventError)throw eventError;
      }
      await admin.rpc('platform_log',{p_actor:actor,p_action:'support.ticket.update',p_tenant:current.tenant_id,p_payload:{ticket_id:ticketId,status,message_added:!!message}});
      return json({ok:true});
    }
    if(['announcements','announcement_save','announcement_delete','tenant_flags_get','tenant_flags_set','admin_logins'].includes(action)&&role!=='owner')
      return json({error:'forbidden'},403);
    if(action==='announcements'){
      const {data,error}=await admin.from('platform_announcements').select('id,title,body,audience,tenant_ids,starts_at,ends_at,is_active,created_at').order('created_at',{ascending:false}).limit(300);
      if(error)throw error;return json({data:data??[]});
    }
    if(action==='announcement_save'){
      const item=obj(body.announcement),id=uuidOf(item.id);
      const payload={title:str(item.title,180),body:str(item.body,5000),audience:item.audience==='selected'?'selected':'all',
        tenant_ids:Array.isArray(item.tenant_ids)?item.tenant_ids.filter((v)=>uuidOf(v)).slice(0,500):[],
        starts_at:str(item.starts_at,50)||new Date().toISOString(),ends_at:str(item.ends_at,50)||null,is_active:item.is_active!==false,created_by:actor};
      const startMs=Date.parse(payload.starts_at),endMs=payload.ends_at===null?null:Date.parse(payload.ends_at);
      const isoDate=(value:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));
      if(payload.title.length<3||!payload.body||(payload.audience==='selected'&&!payload.tenant_ids.length)||!isoDate(payload.starts_at)
        ||(payload.ends_at!==null&&(!isoDate(payload.ends_at)||endMs!<=startMs)))return json({error:'bad_request'},400);
      const query=id?admin.from('platform_announcements').update(payload).eq('id',id):admin.from('platform_announcements').insert(payload);
      const {error}=await query;if(error)throw error;
      await admin.rpc('platform_log',{p_actor:actor,p_action:'announcement.save',p_tenant:null,p_payload:{audience:payload.audience}});
      return json({ok:true});
    }
    if(action==='announcement_delete'){
      const id=uuidOf(body.id);if(!id)return json({error:'bad_request'},400);
      const {error}=await admin.from('platform_announcements').delete().eq('id',id);if(error)throw error;
      await admin.rpc('platform_log',{p_actor:actor,p_action:'announcement.delete',p_tenant:null,p_payload:{id}});
      return json({ok:true});
    }
    if(action==='tenant_flags_get'){
      const tenantId=uuidOf(body.tenant_id);if(!tenantId)return json({error:'bad_request'},400);
      const {data,error}=await admin.from('platform_tenant_feature_flags').select('flag_key,enabled,updated_at').eq('tenant_id',tenantId).order('flag_key');
      if(error)throw error;return json({data:data??[]});
    }
    if(action==='tenant_flags_set'){
      const tenantId=uuidOf(body.tenant_id),key=str(body.flag_key,64),enabled=body.enabled;
      if(!tenantId||! /^[a-z][a-z0-9_]{1,63}$/.test(key)||typeof enabled!=='boolean')return json({error:'bad_request'},400);
      const {error}=await admin.from('platform_tenant_feature_flags').upsert({tenant_id:tenantId,flag_key:key,enabled,updated_by:actor,updated_at:new Date().toISOString()});
      if(error)throw error;await admin.rpc('platform_log',{p_actor:actor,p_action:'tenant.feature_flag.update',p_tenant:tenantId,p_payload:{flag_key:key,enabled}});
      return json({ok:true});
    }
    if(action==='admin_login_event'){
      const forwarded=str(body.ip_address,64)||String(req.headers.get('x-forwarded-for')??'').split(',')[0].trim();
      const ip=/^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]{3,45}$/i.test(forwarded)?forwarded:null;
      const {error}=await admin.from('platform_admin_login_events').insert({user_id:actor,email:str(user.email,254),ip_address:ip,user_agent:str(body.user_agent,500)||str(req.headers.get('user-agent'),500)});
      if(error)throw error;
      return json({ok:true});
    }
    if(action==='admin_logins'){
      if(role!=='owner')return json({error:'forbidden'},403);
      const {data,error}=await admin.from('platform_admin_login_events').select('id,user_id,email,ip_address,user_agent,signed_in_at').order('signed_in_at',{ascending:false}).limit(300);
      if(error)throw error;
      return json({data:data??[]});
    }
    if (action === 'tenant_support' || action === 'tenant_note_add' || action === 'tenant_case_create' || action === 'tenant_case_update') {
      if (!['owner','support'].includes(role)) return json({ error: 'forbidden' }, 403);
      const tenantId = uuidOf(body.tenant_id);
      if (!tenantId) return json({ error: 'bad_request' }, 400);
      const { data: tenant } = await admin.from('tenants').select('id').eq('id', tenantId).maybeSingle();
      if (!tenant) return json({ error: 'not_found' }, 404);
      const actorEmail = str(user.email, 254);
      if (action === 'tenant_support') {
        const { data: notes, error } = await admin.from('platform_tenant_notes').select('id,body,created_by_email,created_at').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(100);
        if (error) throw error;
        return json({ ok: true, data: { notes: notes ?? [] } });
      }
      if (action === 'tenant_note_add') {
        const note = str(body.body, 3000);
        if (note.length < 1) return json({ error: 'bad_request' }, 400);
        const { error } = await admin.from('platform_tenant_notes').insert({ tenant_id: tenantId, body: note, created_by: actor, created_by_email: actorEmail });
        if (error) throw error;
        await admin.rpc('platform_log', { p_actor: actor, p_action: 'tenant.internal_note.add', p_tenant: tenantId, p_payload: { length: note.length } });
        return json({ ok: true });
      }
      if (action === 'tenant_case_create') {
        const subject = str(body.subject, 200), category = str(body.category, 40), message = str(body.message, 3000);
        if (subject.length < 3 || !['support','billing','technical','other'].includes(category)) return json({ error: 'bad_request' }, 400);
        const { data: item, error } = await admin.from('platform_tenant_cases').insert({ tenant_id: tenantId, subject, category, status: 'open', created_by: actor, updated_by: actor, created_by_email: actorEmail, updated_by_email: actorEmail }).select('id').single();
        if (error || !item) throw error ?? new Error('operation_failed');
        const { error: eventError } = await admin.from('platform_tenant_case_events').insert({ tenant_id: tenantId, case_id: item.id, event_type: 'created', message: message || null, status: 'open', actor_id: actor, actor_email: actorEmail });
        if (eventError) throw eventError;
        await admin.rpc('platform_log', { p_actor: actor, p_action: 'tenant.support_case.create', p_tenant: tenantId, p_payload: { case_id: item.id, category } });
        return json({ ok: true, data: { id: item.id } });
      }
      const caseId = uuidOf(body.case_id), status = str(body.status, 20), message = str(body.message, 3000);
      if (!caseId || !['open','in_progress','resolved'].includes(status)) return json({ error: 'bad_request' }, 400);
      const { data: current } = await admin.from('platform_tenant_cases').select('id,status').eq('id', caseId).eq('tenant_id', tenantId).maybeSingle();
      if (!current) return json({ error: 'not_found' }, 404);
      const { error } = await admin.from('platform_tenant_cases').update({ status, updated_by: actor, updated_by_email: actorEmail, updated_at: new Date().toISOString() }).eq('id', caseId).eq('tenant_id', tenantId);
      if (error) throw error;
      if (status !== current.status || message) {
        const { error: eventError } = await admin.from('platform_tenant_case_events').insert({ tenant_id: tenantId, case_id: caseId, event_type: status !== current.status ? 'updated' : 'message', message: message || null, status, actor_id: actor, actor_email: actorEmail });
        if (eventError) throw eventError;
      }
      await admin.rpc('platform_log', { p_actor: actor, p_action: 'tenant.support_case.update', p_tenant: tenantId, p_payload: { case_id: caseId, before_status: current.status, after_status: status, message_added: !!message } });
      return json({ ok: true });
    }
    if (action === 'impersonation_start') {
      const tenantId = uuidOf(body.tenant_id);
      const reason = str(body.reason, 500);
      if (!tenantId || reason.length < 5) return json({ error: 'reason_required' }, 400);
      const { data: tenant } = await admin.from('tenants').select('id,slug,config').eq('id', tenantId).maybeSingle();
      if (!tenant) return json({ error: 'not_found' }, 404);
      const { data: member } = await admin.from('tenant_members').select('user_id').eq('tenant_id', tenantId).eq('role','owner').limit(1).maybeSingle();
      if (!member) return json({ error: 'owner_missing' }, 404);
      const { data: ownerResult, error: ownerError } = await admin.auth.admin.getUserById(member.user_id);
      if (ownerError || !ownerResult.user?.email) return json({ error: 'owner_missing' }, 404);
      const now = new Date(); const expiresAt = new Date(now.getTime() + 30 * 60_000);
      const { data: sessionRow, error: insertError } = await admin.from('platform_impersonation_sessions').insert({ actor_id: actor, tenant_id: tenantId, reason, expires_at: expiresAt.toISOString() }).select('id').single();
      if (insertError || !sessionRow) return json({ error: 'operation_failed' }, 500);
      const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email: ownerResult.user.email });
      if (linkError || !link.properties?.hashed_token) {
        await admin.from('platform_impersonation_sessions').update({ ended_at: new Date().toISOString() }).eq('id',sessionRow.id);
        return json({ error: 'operation_failed' }, 502);
      }
      const { data: ownerSession, error: verifyError } = await caller.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
      if (verifyError || !ownerSession.session) {
        await admin.from('platform_impersonation_sessions').update({ ended_at: new Date().toISOString() }).eq('id',sessionRow.id);
        return json({ error: 'operation_failed' }, 502);
      }
      await admin.rpc('platform_log', { p_actor: actor, p_action: 'impersonation.start', p_tenant: tenantId, p_payload: { session_id: sessionRow.id, reason, expires_at: expiresAt.toISOString(), owner_email: ownerResult.user.email } });
      await admin.from('admin_audit_events').insert({ tenant_id:tenantId,actor_id:actor,entity:'support',entity_id:sessionRow.id,action:'support_started',details:{reason,expires_at:expiresAt.toISOString()} });
      return json({ ok: true, data: { session_id: sessionRow.id, tenant_id: tenantId, tenant_slug: tenant.slug, tenant_name: obj(tenant.config).name, reason, expires_at: expiresAt.toISOString(), owner_session: ownerSession.session } });
    }
    if (action === 'impersonation_check' || action === 'impersonation_end' || action === 'impersonation_log') {
      const sessionId = uuidOf(body.session_id);
      if (!sessionId) return json({ error: 'bad_request' }, 400);
      const { data: active } = await admin.from('platform_impersonation_sessions').select('id,tenant_id,reason,expires_at,ended_at,tenants(slug,config)').eq('id',sessionId).eq('actor_id',actor).maybeSingle();
      if (!active || active.ended_at) return json({ error: 'impersonation_expired' }, 401);
      if (new Date(active.expires_at).getTime() <= Date.now()) {
        const endedAt=new Date().toISOString();
        await admin.from('platform_impersonation_sessions').update({ended_at:endedAt}).eq('id',sessionId).is('ended_at',null);
        await admin.rpc('platform_log',{p_actor:actor,p_action:'impersonation.expired',p_tenant:active.tenant_id,p_payload:{session_id:sessionId}});
        await admin.from('admin_audit_events').insert({tenant_id:active.tenant_id,actor_id:actor,entity:'support',entity_id:sessionId,action:'support_expired',details:{}});
        return json({ error: 'impersonation_expired' }, 401);
      }
      if (action === 'impersonation_end') {
        const endedAt = new Date().toISOString();
        await admin.from('platform_impersonation_sessions').update({ ended_at: endedAt }).eq('id',sessionId);
        await admin.rpc('platform_log', { p_actor: actor, p_action: 'impersonation.end', p_tenant: active.tenant_id, p_payload: { session_id: sessionId } });
        await admin.from('admin_audit_events').insert({ tenant_id:active.tenant_id,actor_id:actor,entity:'support',entity_id:sessionId,action:'support_ended',details:{} });
        return json({ ok: true });
      }
      if (action === 'impersonation_log') {
        await admin.rpc('platform_log', { p_actor: actor, p_action: 'impersonation.action', p_tenant: active.tenant_id, p_payload: { session_id: sessionId, action: str(body.owner_action, 80), succeeded: body.succeeded === true } });
        const ownerAction=str(body.owner_action,80);
        const mutations=new Set(['owner_set_status','staff_set_status','owner_cancel','owner_erase_customer','owner_reschedule','owner_create_booking','owner_block','owner_add_payment','owner_upsert_service','owner_delete_service','owner_upsert_resource','owner_delete_resource','owner_update_notification_settings','owner_update_config','owner_update_legal','owner_telegram_unlink','owner_waitlist_status','owner_upsert_promo','owner_delete_promo','owner_publish_review','owner_respond_price_change']);
        if(mutations.has(ownerAction)) await admin.from('admin_audit_events').insert({tenant_id:active.tenant_id,actor_id:actor,entity:'support',entity_id:sessionId,action:'support_action',details:{owner_action:ownerAction,succeeded:body.succeeded===true}});
      }
      const tenantValue = Array.isArray(active.tenants) ? active.tenants[0] : active.tenants;
      return json({ ok: true, data: { tenant_id: active.tenant_id, tenant_slug: tenantValue?.slug, tenant_name: obj(tenantValue?.config).name, reason: active.reason, expires_at: active.expires_at } });
    }
    if (action === 'admins') {
      if (role !== 'owner') return json({ error: 'forbidden' }, 403);
      const { data: rows, error } = await admin.from('platform_admins').select('user_id,role,is_active,created_at').order('created_at', { ascending: true });
      if (error) return json({ error: 'operation_failed' }, 500);
      const data = await Promise.all((rows ?? []).map(async (row) => {
        const result = await admin.auth.admin.getUserById(row.user_id);
        return { ...row, email: result.data.user?.email ?? '', is_self: row.user_id === actor };
      }));
      return json({ ok: true, data });
    }
    if (action === 'admin_add' || action === 'admin_update' || action === 'admin_disable' || action === 'admin_delete' || action === 'admin_reset_mfa') {
      if (role !== 'owner') return json({ error: 'forbidden' }, 403);
      const targetId = str(body.user_id, 40);
      const targetRole = str(body.role, 20);
      if (action === 'admin_add') {
        const email = str(body.email, 254).toLowerCase();
        if (!EMAIL.test(email) || !['support','finance','read_only','owner'].includes(targetRole)) return json({ error: 'bad_request' }, 400);
        let target = await findUserByEmail(admin, email);
        let created = false;
        if (!target) {
          const result = await admin.auth.admin.createUser({ email, email_confirm: true });
          if (result.error || !result.data.user) return json({ error: 'operation_failed' }, 502);
          target = result.data.user; created = true;
        }
        const { error } = await admin.from('platform_admins').upsert({ user_id: target.id, role: targetRole, is_active: true });
        if (error) return json({ error: 'operation_failed' }, 500);
        const inviteSent = created && !!site && !(await caller.auth.resetPasswordForEmail(email, { redirectTo: `${site.replace(/\/$/, '')}/platform/admin` })).error;
        await admin.rpc('platform_log', { p_actor: actor, p_action: 'admin.add', p_tenant: null, p_payload: { target_user_id: target.id, target_email: email, role: targetRole, created, invite_sent: inviteSent } });
        return json({ ok: true, created, invite_sent: inviteSent });
      }
      if (!UUID.test(targetId)) return json({ error: 'bad_request' }, 400);
      if (targetId === actor) return json({ error: 'self_action_forbidden' }, 400);
      const targetUser = await admin.auth.admin.getUserById(targetId);
      const targetEmail = targetUser.data.user?.email ?? '';
      if (action === 'admin_update') {
        if (!['owner','support','finance','read_only'].includes(targetRole)) return json({ error: 'bad_request' }, 400);
        const { error } = await admin.from('platform_admins').update({ role: targetRole }).eq('user_id', targetId);
        if (error) return json({ error: 'operation_failed' }, 500);
        await admin.rpc('platform_log', { p_actor: actor, p_action: 'admin.role_update', p_tenant: null, p_payload: { target_user_id: targetId, target_email: targetEmail, role: targetRole } });
      } else if (action === 'admin_disable') {
        const { error } = await admin.from('platform_admins').update({ is_active: false }).eq('user_id', targetId);
        if (error) return json({ error: 'operation_failed' }, 500);
        await admin.rpc('platform_log', { p_actor: actor, p_action: 'admin.disable', p_tenant: null, p_payload: { target_user_id: targetId, target_email: targetEmail } });
      } else if (action === 'admin_delete') {
        const { data: targetRow } = await admin.from('platform_admins').select('role,is_active').eq('user_id', targetId).maybeSingle();
        if (!targetRow) return json({ error: 'not_found' }, 404);
        if (targetRow.role === 'owner' && targetRow.is_active) {
          const { count } = await admin.from('platform_admins').select('user_id', { count: 'exact', head: true }).eq('role', 'owner').eq('is_active', true).neq('user_id', targetId);
          if (!count) return json({ error: 'last_owner' }, 409);
        }
        // Убираем и подтверждения входа (Google Authenticator), чтобы при повторном добавлении настройка началась заново.
        const { data: oldFactors } = await admin.auth.admin.mfa.listFactors({ userId: targetId });
        for (const factor of oldFactors?.factors ?? []) await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId: targetId }).catch(() => undefined);
        const { error } = await admin.from('platform_admins').delete().eq('user_id', targetId);
        if (error) return json({ error: 'operation_failed' }, 500);
        await admin.rpc('platform_log', { p_actor: actor, p_action: 'admin.delete', p_tenant: null, p_payload: { target_user_id: targetId, target_email: targetEmail } });
      } else {
        const { data: factors, error: factorsError } = await admin.auth.admin.mfa.listFactors({ userId: targetId });
        if (factorsError) return json({ error: 'operation_failed' }, 500);
        for (const factor of factors.factors) {
          const { error } = await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId: targetId });
          if (error) return json({ error: 'operation_failed' }, 500);
        }
        await admin.rpc('platform_log', { p_actor: actor, p_action: 'admin.mfa_reset', p_tenant: null, p_payload: { target_user_id: targetId, target_email: targetEmail, factors_removed: factors.factors.length } });
      }
      return json({ ok: true });
    }
    let rpc: { name: string; args: Record<string, unknown> } | null = null;
    switch (action) {
      case 'dashboard': rpc = { name: 'platform_dashboard', args: { p_actor: actor } }; break;
      case 'tenants': rpc = { name: 'platform_list_tenants', args: { p_actor: actor, p_search: str(body.search, 80) || null, p_phase: str(body.phase, 20) || null, p_plan: str(body.plan, 20) || null, p_limit: Number(body.limit) || 50, p_offset: Number(body.offset) || 0 } }; break;
      case 'tenant': { const id = uuidOf(body.tenant_id); if (!id) return json({ error: 'bad_request' }, 400); rpc = { name: 'platform_tenant_card', args: { p_actor: actor, p_tenant: id } }; break; }
      case 'tenant_events': { const id = uuidOf(body.tenant_id); if (!id) return json({ error: 'bad_request' }, 400); rpc = { name: 'platform_tenant_events', args: { p_actor: actor, p_tenant: id, p_limit: Number(body.limit) || 50, p_offset: Math.max(0, Number(body.offset) || 0) } }; break; }
      case 'tenant_limits_set': {
        const id=uuidOf(body.tenant_id); if(!id||role!=='owner')return json({error:'forbidden'},403);
        rpc={name:'platform_set_tenant_plan_override',args:{p_actor:actor,p_tenant:id,p_limits:obj(body.limits),p_features:obj(body.features),p_reason:str(body.reason,500)}}; break;
      }
      case 'tenant_lifecycle': {
        const id=uuidOf(body.tenant_id), action=str(body.lifecycle_action,30), reason=str(body.reason,500);
        if(!id||role!=='owner'||reason.length<5)return json({error:'forbidden'},403);
        rpc={name:'platform_tenant_lifecycle',args:{p_actor:actor,p_tenant:id,p_action:action,p_reason:reason}};break;
      }
      case 'billing_documents': rpc={name:'platform_billing_documents_list',args:{p_actor:actor,p_tenant:uuidOf(body.tenant_id)}};break;
      case 'billing_document_save': rpc={name:'platform_billing_document_save',args:{p_actor:actor,p:obj(body.document)}};break;
      case 'subscriptions': rpc = { name: 'platform_list_subscriptions', args: { p_actor: actor, p_phase: str(body.phase, 20) || null, p_limit: Number(body.limit) || 100, p_offset: Math.max(0, Number(body.offset) || 0) } }; break;
      case 'plans': rpc = { name: 'platform_list_plans', args: { p_actor: actor } }; break;
      case 'plan_save': rpc = { name: 'platform_upsert_plan', args: { p_actor: actor, p: obj(body.plan) } }; break;
      case 'payments': rpc = { name: 'platform_list_payments', args: { p_actor: actor, p_status: str(body.status, 20) || null, p_limit: Number(body.limit) || 51, p_offset: Math.max(0, Number(body.offset) || 0) } }; break;
      case 'audit': rpc = { name: 'platform_audit_list', args: { p_actor: actor, p_tenant: uuidOf(body.tenant_id), p_from: str(body.from, 40) || null, p_to: str(body.to, 40) || null, p_action: str(body.audit_action, 100) || null, p_limit: Number(body.limit) || 51, p_offset: Math.max(0, Number(body.offset) || 0) } }; break;
      case 'notifications': rpc = { name: 'platform_notifications', args: { p_actor: actor, p_limit: Number(body.limit) || 200, p_offset: Math.max(0, Number(body.offset) || 0) } }; break;
      case 'notification_delivery': rpc = { name: 'platform_notification_delivery', args: { p_status: str(body.status, 20) || 'all', p_kind: str(body.kind, 40) || 'all', p_limit: Math.max(1, Math.min(100, Number(body.limit) || 50)), p_offset: Math.max(0, Number(body.offset) || 0) } }; break;
      case 'notification_bounces': rpc = { name: 'platform_notification_bounces', args: { p_limit: Math.max(1, Math.min(100, Number(body.limit) || 50)), p_offset: Math.max(0, Number(body.offset) || 0) } }; break;
      case 'notifications_read': {
        const ids = Array.isArray(body.ids) ? body.ids.map(uuidOf).filter((id): id is string => !!id).slice(0,500) : [];
        rpc = { name: 'platform_mark_notifications_read', args: { p_actor: actor, p_ids: ids } }; break;
      }
      case 'settings': rpc = { name: 'platform_get_settings', args: { p_actor: actor } }; break;
      case 'settings_set': {
        const key = str(body.key, 40);
        let value = body.value ?? null;
        // Checkbox values from older cached admin bundles may arrive as strings.
        // Store the billing gate as a JSON boolean either way, especially `false`.
        if (key === 'billing_enabled') {
          if (value === 'true') value = true;
          if (value === 'false') value = false;
          if (typeof value !== 'boolean') return json({ error: 'bad_value' }, 400);
        }
        rpc = { name: 'platform_set_setting', args: { p_actor: actor, p_key: key, p_value: value } };
        break;
      }
      case 'platform_legal_get': rpc = { name: 'platform_get_legal', args: { p_actor: actor } }; break;
      case 'funnel_summary': rpc = { name: 'platform_funnel_summary', args: { p_actor: actor, p_days: Math.min(365, Math.max(1, Number(body.days) || 30)) } }; break;
      case 'funnel_events': rpc = { name: 'platform_funnel_events_list', args: { p_actor: actor, p_limit: Math.min(100, Math.max(1, Number(body.limit) || 20)), p_offset: Math.max(0, Number(body.offset) || 0) } }; break;
      case 'platform_legal_save': rpc = { name: 'platform_set_legal', args: { p_actor: actor, p_value: obj(body.legal) } }; break;
      case 'sync': rpc = { name: 'platform_sync_subscriptions', args: {} }; break;
      case 'subscription_create': {
        const id = uuidOf(body.tenant_id); if (!id || !needKey()) return json({ error: 'bad_request' }, 400);
        rpc = { name: 'platform_create_subscription', args: { p_actor: actor, p_key: idem, p_tenant: id, p: obj(body.subscription) } }; break;
      }
      case 'subscription_action': {
        const id = uuidOf(body.subscription_id); if (!id || !needKey()) return json({ error: 'bad_request' }, 400);
        const type=str(body.type,20), data=obj(body.data);
        if(type==='cancel'&&str(data.reason,500).length<5)return json({error:'reason_required'},400);
        rpc = { name: 'platform_subscription_action', args: { p_actor: actor, p_key: idem, p_sub: id, p_action: type, p: data } }; break;
      }
      case 'payment_create': {
        const id = uuidOf(body.tenant_id); const pay = obj(body.payment);
        const amount = Number(pay.amount_kzt);
        const periodStart = typeof pay.period_start === 'string' ? Date.parse(pay.period_start) : Number.NaN;
        const periodEnd = typeof pay.period_end === 'string' ? Date.parse(pay.period_end) : Number.NaN;
        const receivedAt = pay.received_at == null || pay.received_at === ''
          ? Number.NaN
          : typeof pay.received_at === 'string' ? Date.parse(pay.received_at) : Number.NaN;
        const method = pay.method == null || pay.method === '' ? 'other' : String(pay.method);
        const note = pay.note == null ? '' : pay.note;
        if (!id || !needKey() || !Number.isSafeInteger(amount) || amount < 1 || amount > 2147483647
          || !Number.isFinite(periodStart) || !Number.isFinite(periodEnd) || periodEnd <= periodStart
          || !['cash','kaspi','transfer','card','other'].includes(method)
          || (pay.received_at != null && pay.received_at !== '' && !Number.isFinite(receivedAt))
          || typeof note !== 'string' || note.length > 2000) return json({ error: 'bad_request' }, 400);
        pay.amount_kzt = amount;
        pay.method = method;
        rpc = { name: 'platform_create_payment', args: { p_actor: actor, p_key: idem, p_tenant: id, p: pay } }; break;
      }
      case 'payment_confirm': { const id = uuidOf(body.payment_id); if (!id) return json({ error: 'bad_request' }, 400); rpc = { name: 'platform_confirm_payment', args: { p_actor: actor, p_payment: id } }; break; }
      case 'payment_refund': { const id = uuidOf(body.payment_id); if (!id) return json({ error: 'bad_request' }, 400); rpc = { name: 'platform_refund_payment', args: { p_actor: actor, p_payment: id, p_reason: str(body.reason, 300) } }; break; }
      case 'payment_fail': { const id = uuidOf(body.payment_id); if (!id) return json({ error: 'bad_request' }, 400); rpc = { name: 'platform_fail_payment', args: { p_actor: actor, p_payment: id, p_reason: str(body.reason, 300) || null } }; break; }

      case 'create_tenant': {
        const t = obj(body.tenant);
        const email = str(t.owner_email, 254).toLowerCase();
        const slug = str(t.slug, 40).toLowerCase();
        if (!needKey() || !EMAIL.test(email) || !/^[a-z0-9-]{2,40}$/.test(slug) || str(t.name, 80).length < 2) return json({ error: 'bad_request' }, 400);
        const limit = await admin.rpc('consume_platform_rate', { p_scope: 'platform_admin', p_key: `create:${actor}`, p_limit: 30, p_window: 3600 });
        if (limit.error) return json({ error: 'temporarily_unavailable' }, 503);
        if (limit.data !== true) return json({ error: 'rate_limited' }, 429);

        // владелец: привязываем существующего пользователя или создаём нового (Auth Admin API)
        let owner = await findUserByEmail(admin, email);
        let createdUser = false;
        if (!owner) {
          const created = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: str(t.owner_name, 120) } });
          if (created.error || !created.data.user) return json({ error: 'owner_create_failed' }, 502);
          owner = created.data.user; createdUser = true;
        }
        const { data, error } = await admin.rpc('platform_create_tenant', { p_actor: actor, p_key: idem, p: { ...t, slug, owner_email: email, owner_user_id: owner.id } });
        if (error) {
          // транзакция в БД откатилась целиком; созданный пользователь переиспользуется при повторе
          const code = KNOWN.find((k) => error.message?.includes(k));
          if (code) return json({ error: code }, ERROR_STATUS[code] ?? 400);
          console.error('create_tenant failed:', redact(error.message));
          return json({ error: 'operation_failed' }, 500);
        }
        if (!(await ensureOwnerMembership(admin, String((data as { tenant_id?: string }).tenant_id), owner.id))) return json({ error: 'operation_failed' }, 500);
        // приглашение: письмо для установки пароля (только для вновь созданного пользователя)
        let invited = false;
        if (createdUser && site) {
          const { error: inviteError } = await caller.auth.resetPasswordForEmail(email, { redirectTo: `${site.replace(/\/$/, '')}/s/${slug}/owner` });
          invited = !inviteError;
          if (inviteError) console.error('invite failed:', inviteError.message);
        }
        return json({ ...(data as object), owner_user_id: owner.id, owner_created: createdUser, invite_sent: invited });
      }

      case 'resend_invite': {
        const email = str(body.email, 254).toLowerCase(); const slug = str(body.slug, 40).toLowerCase();
        if (!EMAIL.test(email) || !/^[a-z0-9-]{2,40}$/.test(slug) || !site) return json({ error: 'bad_request' }, 400);
        const { error } = await caller.auth.resetPasswordForEmail(email, { redirectTo: `${site.replace(/\/$/, '')}/s/${slug}/owner` });
        await admin.rpc('platform_log', { p_actor: actor, p_action: 'owner.resend_invite', p_tenant: null, p_payload: { email, slug, sent: !error } });
        if (error) {
          const detail = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
          console.error('resend_invite email delivery failed:', { status: error.status, code: error.code, message: redact(error.message) });
          const reason = /rate.?limit|too many requests/.test(detail) ? 'invite_rate_limited'
            : /redirect|validation_failed/.test(detail) ? 'invite_redirect_not_allowed'
            : /email_address_not_authorized|smtp|email_provider_disabled/.test(detail) ? 'invite_email_provider_error'
            : 'invite_email_failed';
          return json({ error: reason }, 502);
        }
        return json({ ok: true });
      }
      default: return json({ error: 'unknown_action' }, 400);
    }

    const { data, error } = await admin.rpc(rpc.name, rpc.args);
    if (error) {
      const code = KNOWN.find((k) => error.message?.includes(k));
      if (code) return json({ error: code }, ERROR_STATUS[code] ?? 400);
      console.error(`${action} failed:`, redact(error.message));
      return json({ error: 'operation_failed' }, 500);
    }
    return json({ ok: true, data });
  } catch (e) {
    console.error('platform-admin error:', (e as Error).message);
    return json({ error: 'temporarily_unavailable' }, 503);
  }
}));
