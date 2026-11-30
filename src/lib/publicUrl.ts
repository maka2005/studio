// Публичный адрес сайта. Ссылки в письмах и «поделиться» не должны зависеть от
// того, открыл ли пользователь устаревший vercel.app-алиас или preview-домен.
export const PUBLIC_SITE_URL = 'https://www.renvio.tech';

type LocationLike = { hostname: string; origin: string };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Возвращает канонический origin в проде и текущий — для локальной разработки. */
export function resolvePublicOrigin(location: LocationLike | null = null): string {
  if (!location) return PUBLIC_SITE_URL;
  const hostname = location.hostname.toLowerCase();
  if (LOCAL_HOSTS.has(hostname) || hostname.endsWith('.localhost')) return location.origin;
  return PUBLIC_SITE_URL;
}

export function publicOrigin(): string {
  return resolvePublicOrigin(typeof window === 'undefined' ? null : window.location);
}

export function publicUrl(path = '/'): string {
  return `${publicOrigin()}${path.startsWith('/') ? path : `/${path}`}`;
}
