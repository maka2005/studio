import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLocale } from '../../../lib/locale';
import { usePlatformLegal } from '../../hooks/usePlatformLegal';
import { Logo } from '../../../components/BrandMark';
import './Footer.scss';

type Health = 'loading' | 'operational' | 'degraded' | 'outage' | 'unknown';

function InstagramIcon() {
  return (
    <svg className="footer__social-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="17.5" cy="6.8" r="1.1" fill="currentColor" />
    </svg>
  );
}

function TelegramIcon() {
  return (
    <svg className="footer__social-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M21.7 3.3 18.5 20c-.24 1.2-.88 1.5-1.79.94l-4.95-3.65-2.39 2.3c-.26.26-.48.48-.98.48l.35-5.04 9.18-8.3c.4-.35-.09-.55-.62-.2L6.06 13.72l-4.83-1.51c-1.05-.33-1.07-1.05.22-1.56L20.34 3.1c.87-.32 1.63.21 1.36 1.56Z" />
    </svg>
  );
}

function useHealth(): Health {
  const [state, setState] = useState<Health>('loading');
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch('/api/health', { cache: 'no-store' });
        const data = await r.json();
        if (alive)
          setState(
            ['operational', 'degraded', 'outage'].includes(data?.status) ? data.status : 'unknown',
          );
      } catch {
        if (alive) setState('unknown');
      }
    };
    void load();
    const id = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);
  return state;
}

export function Footer() {
  const health = useHealth();
  const { t } = useLocale();
  const { contacts } = usePlatformLegal();
  const statusText: Record<Health, string> = {
    loading: t.footerStatusLoading,
    operational: t.footerStatusOperational,
    degraded: t.footerStatusDegraded,
    outage: t.footerStatusOutage,
    unknown: t.footerStatusUnknown,
  };

  return (
    <footer className="footer">
      <div className="container footer__grid">
        <div>
          <p className="footer__brand">
            <Logo height={16} />
          </p>
          <p className="footer__text">{t.footerDescription}</p>
          <div className="footer__socials" aria-label={t.footerSocials}>
            <b>{t.footerSocials}</b>
            <a href="https://www.instagram.com/renvio_official/" target="_blank" rel="noopener noreferrer">
              <InstagramIcon />
              {t.footerInstagram}
            </a>
            <a href="https://t.me/RenvioSystem_bot" target="_blank" rel="noopener noreferrer">
              <TelegramIcon />
              {t.footerTelegram}
            </a>
          </div>
        </div>

        <nav className="footer__nav" aria-label={t.footerNavigation}>
          <Link to="/">{t.home}</Link>
          <Link to="/features">{t.features}</Link>
          <Link to="/pricing">{t.pricing}</Link>
          <Link to="/contact">{t.contacts}</Link>
          <Link to="/privacy">{t.footerPrivacy}</Link>
          <Link to="/offer">{t.footerOffer}</Link>
        </nav>

        <div className="footer__contacts">
          <b>{t.footerForBusiness}</b>
          <span>{t.footerLead}</span>
          <Link to="/contact">{t.footerRequest}</Link>
          {contacts.phone && (
            <a href={`tel:${contacts.phone.replace(/[^+\d]/g, '')}`}>{contacts.phone}</a>
          )}
          {contacts.email && (
            <a href={`mailto:${contacts.email}`}>{contacts.email}</a>
          )}
        </div>
      </div>
      <div className="container footer__bottom">
        <span>
          © {new Date().getFullYear()} Renvio. {t.footerRights}
        </span>
        <a className="footer__status" href="/status">
          <span className={`footer__status-dot is-${health}`} aria-hidden="true" />
          {statusText[health]}
        </a>
      </div>
    </footer>
  );
}
