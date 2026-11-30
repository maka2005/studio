import { installCsrfFetchGuard } from './csrf';
import { attributionPayload } from './attribution';

export type FunnelEventName =
  | 'demo_start'
  | 'lead_submit'
  | 'connect'
  | 'payment_request'
  | 'payment_confirm'
  | 'first_booking';

const SESSION_KEY = 'studio-funnel-session';
const lastSent = new Map<string, number>();

// Публичный номер счётчика Яндекс Метрики — не секрет. Переменная окружения
// позволяет подменить счётчик без правки кода (например, для локальной проверки).
const DEFAULT_METRIKA_ID = '114790123';
const METRIKA_SCRIPT = 'https://mc.yandex.ru/metrika/tag.js';

// Счётчик подключается только на публичных маркетинговых страницах: кабинеты,
// запись клиентов и служебные экраны не должны попадать в аналитику.
const MARKETING_PATHS = new Set(['/', '/features', '/pricing', '/contact', '/privacy', '/offer']);

// Локальная разработка и preview-деплои не засоряют статистику продакшена.
// Явно заданный VITE_YANDEX_METRIKA_ID разрешает счётчик на любом хосте —
// это нужно для проверки перед деплоем.
const PRODUCTION_HOSTS = new Set(['www.renvio.tech', 'renvio.tech']);

export function getFunnelSessionId(): string {
  try {
    let id = sessionStorage.getItem(SESSION_KEY);
    if (!id) {
      id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return 'unknown';
  }
}

/**
 * Событие воронки пишется в наш бэкенд — без зависимости от GA/блокировщиков.
 * Внешние счётчики не дублируют события: Метрика собирает только просмотры
 * маркетинговых страниц, а воронка остаётся в собственной базе.
 */
export function trackEvent(name: FunnelEventName, props: Record<string, string | number | boolean> = {}) {
  try {
    const key = `${name}:${Object.values(props).join(':')}`;
    const now = Date.now();
    if (now - (lastSent.get(key) ?? 0) < 3000) return;
    lastSent.set(key, now);
    void fetch('/api/platform?action=event', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, props, sessionId: getFunnelSessionId(), attribution: attributionPayload() }),
    }).catch(() => { /* аналитика не должна ломать форму */ });
  } catch {
    // Аналитика не должна ломать пользовательский сценарий.
  }
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    ym?: (...args: unknown[]) => void;
    Sentry?: { init: (opts: Record<string, unknown>) => void };
  }
}

function loadScript(src: string, attrs: Record<string, string> = {}) {
  if (document.querySelector(`script[src="${src}"]`)) return;
  const s = document.createElement('script');
  s.async = true;
  s.src = src;
  for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
  document.head.appendChild(s);
}

function normalizePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

// Телефон из CTA и служебные токены не должны попадать в отчёты Метрики.
const PRIVATE_QUERY_PARAMS = new Set(['phone', 'email', 'tel', 'token', 'code']);

function metrikaUrl(pathname = window.location.pathname, search = window.location.search): string {
  try {
    const url = new URL(`${window.location.origin}${normalizePath(pathname)}${search}`);
    for (const key of [...url.searchParams.keys()]) {
      if (PRIVATE_QUERY_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return `${window.location.origin}${normalizePath(pathname)}`;
  }
}

/** true для публичных маркетинговых маршрутов, где разрешена Яндекс Метрика. */
export function isMarketingPath(pathname: string): boolean {
  return MARKETING_PATHS.has(normalizePath(pathname));
}

function resolveMetrikaId(): string | null {
  if (typeof window === 'undefined') return null;
  const configured = (import.meta.env.VITE_YANDEX_METRIKA_ID as string | undefined)?.trim();
  const id = configured || DEFAULT_METRIKA_ID;
  if (!/^\d{1,12}$/.test(id)) return null;
  if (!configured && !PRODUCTION_HOSTS.has(window.location.hostname.toLowerCase())) return null;
  return id;
}

let metrikaState: 'idle' | 'disabled' | 'ready' = 'idle';
let metrikaCounterId = '';

/** Загружает и инициализирует счётчик ровно один раз. */
function ensureMetrika(): 'disabled' | 'ready' | 'initialized' {
  if (metrikaState === 'ready') return 'ready';
  if (metrikaState === 'disabled') return 'disabled';

  const id = resolveMetrikaId();
  if (!id) {
    metrikaState = 'disabled';
    return 'disabled';
  }

  try {
    (function (m: any, e: Document, t: string, r: string, i: string) {
      m[i] = m[i] || function (...args: unknown[]) { (m[i].a = m[i].a || []).push(args); };
      m[i].l = 1 * Date.now();
      const k = e.createElement(t) as HTMLScriptElement;
      const a = e.getElementsByTagName(t)[0];
      k.async = true;
      k.src = r;
      a?.parentNode?.insertBefore(k, a);
    })(window, document, 'script', `${METRIKA_SCRIPT}?id=${encodeURIComponent(id)}`, 'ym');

    window.ym?.(Number(id), 'init', {
      ssr: true,
      webvisor: true,
      clickmap: true,
      ecommerce: 'dataLayer',
      referrer: document.referrer,
      url: metrikaUrl(),
      accurateTrackBounce: true,
      trackLinks: true,
    });
    metrikaCounterId = id;
    metrikaState = 'ready';
    return 'initialized';
  } catch {
    metrikaState = 'disabled';
    return 'disabled';
  }
}

/**
 * Хит при смене маршрута в SPA. При инициализации счётчик сам отправляет
 * просмотр текущей страницы, поэтому на первом рендере передайте skipInitial.
 */
export function trackMarketingPageView(pathname: string, search = '', skipInitial = false) {
  if (!isMarketingPath(pathname)) return;
  const state = ensureMetrika();
  if (state === 'disabled' || state === 'initialized') return;
  if (skipInitial || !metrikaCounterId) return;
  window.ym?.(Number(metrikaCounterId), 'hit', metrikaUrl(pathname, search));
}

export function initObservability() {
  // Часть страниц отправляет POST в /api/owner и /api/platform напрямую: общий guard добавляет
  // x-csrf-token один раз на старте приложения, чтобы не держать токен в каждом обработчике.
  try {
    installCsrfFetchGuard();
  } catch {
    // Защита не должна ломать запуск приложения.
  }
  try {
    const gaId = import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined;
    const sentryDsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;

    if (gaId) {
      loadScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`);
      window.dataLayer = window.dataLayer || [];
      window.gtag = function gtag(...args: unknown[]) { window.dataLayer!.push(args); };
      window.gtag('js', new Date());
      window.gtag('config', gaId, { anonymize_ip: true });
    }

    if (isMarketingPath(window.location.pathname)) {
      ensureMetrika();
    }

    if (sentryDsn) {
      loadScript('https://browser.sentry-cdn.com/8.45.1/bundle.tracing.replay.min.js', { crossorigin: 'anonymous' });
      const start = () => {
        if (window.Sentry) {
          window.Sentry.init({
            dsn: sentryDsn,
            environment: import.meta.env.MODE,
            tracesSampleRate: 0.1,
            replaysSessionSampleRate: 0,
            replaysOnErrorSampleRate: 0.1,
          });
        } else {
          setTimeout(start, 300);
        }
      };
      start();
    }
  } catch {
    // observability must never break app startup
  }
}
