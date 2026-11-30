import { describe, expect, it } from 'vitest';
import { isMarketingPath, trackMarketingPageView } from './observability';

describe('isMarketingPath', () => {
  it('разрешает только публичные маркетинговые маршруты', () => {
    for (const path of ['/', '/features', '/pricing', '/contact', '/privacy', '/offer']) {
      expect(isMarketingPath(path), path).toBe(true);
      expect(isMarketingPath(path === '/' ? '/' : `${path}/`), path).toBe(true);
    }

    for (const path of [
      '/s/graphite',
      '/s/graphite/owner',
      '/platform/admin',
      '/status',
      '/api/health',
      '/features/extra',
    ]) {
      expect(isMarketingPath(path), path).toBe(false);
    }
  });
});

describe('trackMarketingPageView', () => {
  it('не подключает счётчик на страницах кабинетов и записи', () => {
    trackMarketingPageView('/s/graphite', '?lang=ru');
    expect(document.querySelector('script[src^="https://mc.yandex.ru"]')).toBeNull();
  });
});
