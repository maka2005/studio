import { useEffect, useRef } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useLocale } from '../../../lib/locale';
import { trackMarketingPageView } from '../../../lib/observability';
import { Header } from './Header';
import { Footer } from './Footer';

export function Layout() {
  const { pathname, search } = useLocation();
  const { t } = useLocale();
  const lastTracked = useRef<string | null>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  useEffect(() => {
    const current = `${pathname}${search}`;
    // StrictMode повторно запускает эффект на монтировании — не шлём второй хит.
    if (lastTracked.current === current) return;
    trackMarketingPageView(pathname, search, lastTracked.current === null);
    lastTracked.current = current;
  }, [pathname, search]);

  return (
    <div className="marketing-site">
      <a className="skip-link" href="#main">
        {t.skipToContent}
      </a>
      <Header />
      <main id="main" className="marketing-main">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
