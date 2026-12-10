import '../styles.css';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { assetUrl, loadBusiness, type Ctx } from '../lib/tenant';
import { Calendar, Grid, Home, User } from '../lib/icons';
import { BookingFlow } from '../components/BookingFlow';
import { BootstrapLoading } from '../components/BootstrapLoading';
import { Logo } from '../components/BrandMark';
import { TenantImage } from '../components/TenantImage';
import { fetchBookingOpen } from '../lib/api';
import { useClientMessages } from '../lib/clientLocale';
import { useLocale } from '../lib/locale';
import { publicUrl } from '../lib/publicUrl';
import { BUSINESS_TYPES } from '../lib/businessTypes';

function setSeoMeta(attr: 'name' | 'property', key: string, value: string) {
  let meta = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute(attr, key);
    document.head.appendChild(meta);
  }
  meta.content = value;
}

function setCanonical(url: string) {
  let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    document.head.appendChild(canonical);
  }
  canonical.href = url;
}

export function Shell() {
  const { slug = '' } = useParams();
  const location = useLocation();
  const isOwner = location.pathname.includes('/owner');
  const { locale, setLocale } = useLocale();
  const { m } = useClientMessages();
  const q = useQuery({ queryKey: ['business', slug], queryFn: () => loadBusiness(slug) });
  const bookingOpen = useQuery({ queryKey: ['booking-open', slug], queryFn: () => fetchBookingOpen(slug), staleTime: 15_000, refetchOnWindowFocus: true, enabled: !!slug });
  const [booking, setBooking] = useState<{ service?: string } | null>(null);
  const [heroReadyKey, setHeroReadyKey] = useState<string | null>(null);
  const serviceConsumed = useRef(false);
  const b = q.data;
  const base = `/s/${slug}`;
  const pathname = location.pathname.replace(/\/+$/, '') || base;
  const pageKey = `${slug}:${pathname}`;
  const isPublicLanding = !isOwner && pathname === base;
  useEffect(() => {
    if (!isPublicLanding || !b) return;
    const timeout = window.setTimeout(() => setHeroReadyKey(pageKey), 10_000);
    return () => window.clearTimeout(timeout);
  }, [pageKey, isPublicLanding, b]);
  useEffect(() => { if (isOwner) setBooking(null); }, [isOwner]);
  useEffect(() => {
    if (!b) return;
    const base = `/s/${slug}`;
    const pathname = location.pathname.replace(/\/+$/, '') || base;
    const isPublicLanding = pathname === base;
    const isServiceCatalog = pathname === `${base}/services` && b.services.length > 0;
    const shouldIndex = (isPublicLanding || isServiceCatalog) && !b.demo;
    const businessKind = ({
      autoservice: 'автосервис',
      detailing: 'детейлинг-студия',
      carwash: 'автомойка',
      tires: 'шиномонтаж',
      barbershop: 'барбершоп',
      beauty: 'салон красоты',
      other: 'сервис',
    } as Record<string, string>)[b.business_type] ?? BUSINESS_TYPES.find((item) => item.code === b.business_type)?.label ?? 'сервис';
    const serviceNames = b.services.slice(0, 4).map((service) => service.name).join(', ');
    const defaultTitle = isServiceCatalog
      ? `${b.name} — услуги и цены`
      : isPublicLanding
        ? `${b.name} — ${businessKind} · запись онлайн`
        : b.name;
    const title = (isPublicLanding ? b.seo.title.trim() : '') || defaultTitle;
    const fallbackDescription = isServiceCatalog
      ? `${b.name}: услуги и цены — ${serviceNames}. Онлайн-запись на удобное время.`
      : `${b.name}: услуги, контакты и онлайн-запись. ${b.address ? `Адрес: ${b.address}.` : ''}`;
    const description = ((isPublicLanding ? b.seo.description.trim() : '') || (isPublicLanding ? b.description.trim() : '') || fallbackDescription)
      .replace(/\s+/g, ' ')
      .slice(0, 300);
    const canonical = publicUrl(pathname);
    const customHero = b.images.hero && b.images.hero !== '/servio-default.svg';
    const imagePath = b.seo.social_image.trim() || (customHero ? assetUrl(slug, b.images.hero) : '/og-renvio.png');
    const image = /^https?:\/\//i.test(imagePath) ? imagePath : publicUrl(imagePath);
    const robots = shouldIndex
      ? 'index, follow, max-image-preview:large'
      : pathname.startsWith(`${base}/legal/`)
        ? 'noindex, follow'
        : 'noindex, nofollow';

    document.title = title;
    document.documentElement.lang = locale === 'kk' ? 'kk-KZ' : 'ru-KZ';
    document.documentElement.style.setProperty('--accent', b.accent);
    setSeoMeta('name', 'description', description);
    setSeoMeta('name', 'robots', robots);
    setCanonical(canonical);
    setSeoMeta('property', 'og:type', 'website');
    setSeoMeta('property', 'og:site_name', b.name);
    setSeoMeta('property', 'og:locale', locale === 'kk' ? 'kk_KZ' : 'ru_KZ');
    setSeoMeta('property', 'og:title', title);
    setSeoMeta('property', 'og:description', description);
    setSeoMeta('property', 'og:url', canonical);
    setSeoMeta('property', 'og:image', image);
    setSeoMeta('property', 'og:image:alt', `${b.name} — ${businessKind}`);
    setSeoMeta('name', 'twitter:card', 'summary_large_image');
    setSeoMeta('name', 'twitter:title', title);
    setSeoMeta('name', 'twitter:description', description);
    setSeoMeta('name', 'twitter:image', image);

    document.querySelector('script[data-tenant-seo]')?.remove();
    let schema: HTMLScriptElement | undefined;
    if (shouldIndex) {
      const schemaType = ({ autoservice: 'AutoRepair', detailing: 'AutoRepair', carwash: 'CarWash', tires: 'AutoRepair', barbershop: 'BarberShop', beauty: 'BeautySalon', other: 'LocalBusiness' } as Record<string, string>)[b.business_type] ?? 'LocalBusiness';
      const structuredData = {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': schemaType,
            '@id': `${canonical}#business`,
            name: b.name,
            description: b.seo.description || b.description || undefined,
            url: canonical,
            image,
            telephone: b.phone || undefined,
            address: b.address ? { '@type': 'PostalAddress', streetAddress: b.address, addressCountry: 'KZ' } : undefined,
          },
          { '@type': 'WebPage', '@id': `${canonical}#webpage`, url: canonical, name: title, description, about: { '@id': `${canonical}#business` }, isPartOf: { '@id': `${publicUrl('/')}#website` }, inLanguage: locale === 'kk' ? 'kk-KZ' : 'ru-KZ' },
          { '@type': 'BreadcrumbList', itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Главная Renvio', item: publicUrl('/') },
            { '@type': 'ListItem', position: 2, name: b.name, item: canonical },
          ] },
        ],
      };
      schema = document.createElement('script');
      schema.type = 'application/ld+json';
      schema.dataset.tenantSeo = 'true';
      schema.text = JSON.stringify(structuredData);
      document.head.appendChild(schema);
    }
    const l = document.createElement('link'); l.rel = 'manifest'; l.href = `/tenants/${slug}.webmanifest`; document.head.appendChild(l);
    return () => { l.remove(); schema?.remove(); };
  }, [b, slug, location.pathname, locale]);
  useEffect(() => {
    if (!q.isError && !(q.isSuccess && !q.data)) return;
    document.title = 'Страница не найдена | Renvio';
    setSeoMeta('name', 'robots', 'noindex, nofollow');
  }, [q.isError, q.isSuccess, q.data]);
  // Ссылка вида /s/slug?service=... из Telegram/рассылки сразу открывает мастера с услугой.
  useEffect(() => {
    if (isOwner || serviceConsumed.current) return;
    const url = new URL(window.location.href);
    const service = url.searchParams.get('service');
    if (!service) return;
    serviceConsumed.current = true;
    setBooking({ service });
    url.searchParams.delete('service');
    const search = url.searchParams.toString();
    window.history.replaceState(null, '', `${url.pathname}${search ? `?${search}` : ''}${url.hash}`);
  }, [b, isOwner]);
  if (q.isPending) return <BootstrapLoading />;
  if (q.isError || !b) return <p className="pad">{m.shell.notFound} <button className="link" onClick={() => q.refetch()}>{m.shell.retry}</button></p>;
  // null/undefined = статус неизвестен: интерфейс записи не блокируем.
  const openState: boolean | null = bookingOpen.data ?? null;
  const heroReady = heroReadyKey === pageKey;
  const ctx: Ctx = { b, openBooking: (service) => setBooking({ service }), onHeroReady: () => setHeroReadyKey(pageKey), bookingOpen: openState };
  return (<>
    <header className="top"><Link to={base} className="brand"><TenantImage src={assetUrl(slug, b.images.logo)} alt="" width={40} height={40} sizes="40px" priority />{b.short_name}</Link>
      <div className="row">
        {!isOwner && <div className="lang-switch" role="group" aria-label={m.shell.language}>
          <button type="button" aria-pressed={locale === 'ru'} onClick={() => setLocale('ru')}>RU</button>
          <span className="lang-switch__divider" aria-hidden="true" />
          <button type="button" aria-pressed={locale === 'kk'} onClick={() => setLocale('kk')}>KK</button>
        </div>}
        {b.client_profile && <Link to={`${base}/profile`} className="icon-btn" aria-label={m.shell.profile}><User /></Link>}</div></header>
    {!isOwner && openState === false && <div className="page"><section className="card col" role="status">
      <b>{m.shell.pausedTitle}</b>
      <p className="muted">{m.shell.pausedText(b.phone)}</p>
    </section></div>}
    <main className={isOwner ? 'admin-main' : undefined}><Outlet context={ctx} /></main>
    {!isOwner && <div className="page legal-links"><Link to={`${base}/legal/privacy`}>{m.shell.legalPrivacy}</Link><Link to={`${base}/legal/terms`}>{m.shell.legalTerms}</Link><Link to={`${base}/legal/consent`}>{m.shell.legalConsent}</Link><Link to={`${base}/legal/storage`}>{m.shell.legalStorage}</Link></div>}
    {!isOwner && <div className="page powered"><a href="/" target="_blank" rel="noopener" aria-label="Renvio — система онлайн-записи для сервисов"><span>{m.shell.powered}</span><Logo height={10} /></a></div>}
    {!isOwner && <nav className="tabs" aria-label={m.shell.sections}>
      <NavLink end to={base}><Home />{m.shell.navHome}</NavLink><NavLink to={`${base}/services`}><Grid />{m.shell.navServices}</NavLink><NavLink to={`${base}/booking`}><Calendar />{m.shell.navMyBooking}</NavLink></nav>
    }
    {!isOwner && booking && <BookingFlow b={b} initialService={booking.service} bookingOpen={openState} onClose={() => setBooking(null)} />}
    {isPublicLanding && !heroReady && <BootstrapLoading overlay />}
  </>);
}
