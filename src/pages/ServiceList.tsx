import { useEffect, useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { assetUrl, type Ctx } from '../lib/tenant';
import { duration, money } from '../lib/format';
import { Arrow, Car, Drop, Shield, Sparkle } from '../lib/icons';
import { useServices } from '../lib/useServices';
import { useFavorites } from '../lib/favorites';
import { ALL_SERVICES_CATEGORY, filterServices, localizeCategory, serviceCategories } from '../lib/serviceCatalog';
import { useClientMessages } from '../lib/clientLocale';
import { ServiceCategoryAccordion } from '../components/ServiceCategoryAccordion';
import { Sheet } from '../components/Sheet';
import { TenantImage } from '../components/TenantImage';
const ICONS = [Drop, Car, Sparkle, Shield];
export function ServiceList({ limit }: { limit?: number }) {
  const { b, openBooking, bookingOpen } = useOutletContext<Ctx>();
  const { locale, m } = useClientMessages();
  const services = useServices(b); const favorites = useFavorites(b.slug);
  const [onlyFavorites, setOnlyFavorites] = useState(false); const [search, setSearch] = useState(''); const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const [details, setDetails] = useState<(typeof services)[number] | null>(null);
  useEffect(() => { setSearch(''); }, [locale]);
  const categories = useMemo(() => serviceCategories(services, locale), [services, locale]);
  useEffect(() => { setExpandedCategory((current) => current && categories.includes(current) ? current : categories[0] ?? null); }, [categories]);
  const matching = limit ? services : filterServices(services, search, ALL_SERVICES_CATEGORY, locale);
  const shown = matching.slice(0, limit).filter((s) => !onlyFavorites || favorites.has(s.name));
  const groups = categories.map((label) => ({
    label,
    services: shown.filter((service) => localizeCategory(service.category ?? '', locale) === label),
  })).filter((group) => group.services.length > 0);
  const visibleExpandedCategory = groups.some((group) => group.label === expandedCategory) ? expandedCategory : groups.length === 1 ? groups[0]!.label : null;
  const exactDetailPhotos = details ? b.gallery.filter((work) => work.caption.trim().toLocaleLowerCase() === details.name.trim().toLocaleLowerCase()) : [];
  const detailPhotos = exactDetailPhotos.length ? exactDetailPhotos : b.gallery;
  const renderServices = (rows: typeof shown) => rows.map((s, i) => { const Icon = ICONS[i % ICONS.length]!; const saved = favorites.has(s.name); return (
    <div key={s.name} className="svc">
      <span className="sico"><Icon /></span>
      <button className="service-choice" onClick={() => setDetails(s)} aria-label={`${s.name}: подробности`}>
        <span className="service-info"><b>{s.name}</b><span className="muted small">{s.category} · {duration(s.duration_minutes)}</span></span>
        <span className="service-price"><b>{s.price_from ? m.common.from : ''}{money(s.price, b.currency)}</b><span className="muted small">{m.services.book}</span></span>
        <Arrow className="service-arrow" />
      </button>
      <button className={`favorite-toggle ${saved ? 'is-favorite' : ''}`} type="button" aria-label={saved ? m.services.removeFavorite(s.name) : m.services.addFavorite(s.name)} aria-pressed={saved} onClick={() => favorites.toggle(s.name)}><span aria-hidden="true">{saved ? '♥' : '♡'}</span></button>
    </div>); });
  return (<>
    {details && <Sheet title={details.name} sub={localizeCategory(details.category ?? '', locale)} onClose={() => setDetails(null)}>
      <div className="service-details">
        <div className="service-details-facts"><span>{duration(details.duration_minutes)}</span><span>{localizeCategory(details.category ?? '', locale)}</span></div>
        {detailPhotos.length > 0 && <section className="service-details-work"><div className="row between"><b>{exactDetailPhotos.length ? 'Примеры этой услуги' : 'Работы студии'}</b><span className="muted small">{detailPhotos.length} фото</span></div><div className="service-details-gallery">{detailPhotos.slice(0, 6).map((work) => <figure key={work.image}><TenantImage src={assetUrl(b.slug, work.image)} alt={work.caption || 'Работа студии'} width={480} height={360} sizes="(max-width: 600px) 44vw, 240px" fit="cover" /><figcaption>{work.caption}</figcaption></figure>)}</div></section>}
        <div className="service-details-price"><span className="muted">Стоимость</span><b>{details.price_from ? m.common.from : ''}{money(details.price, b.currency)}</b></div>
        <button className="btn" onClick={() => { const name = details.name; setDetails(null); openBooking(name); }}>{m.services.book}</button>
      </div>
    </Sheet>}
    {!limit && <>
      {bookingOpen === false && <p className="note" role="status">{m.services.pausedNote}</p>}
      <label className="sr-only" htmlFor={`service-search-${b.slug}`}>{m.services.searchLabel}</label>
      <input id={`service-search-${b.slug}`} className="field catalog-search" type="search" placeholder={m.services.searchPlaceholder} value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="catalog-toolbar"><span className="muted small">{m.services.count(shown.length, matching.length)}</span><button className={`favorites-filter ${onlyFavorites ? 'active' : ''}`} aria-pressed={onlyFavorites} onClick={() => setOnlyFavorites((v) => !v)}><span aria-hidden="true">♡</span>{m.services.favorites}<span className="favorites-count">{favorites.items.length}</span></button></div>
    </>}
    { !limit && categories.length > 1 ? groups.length > 0 ? <ServiceCategoryAccordion label={m.services.categoriesLabel} groups={groups.map((group) => ({ label: group.label, count: group.services.length, content: <div className="card list service-category-list">{renderServices(group.services)}</div> }))} expanded={visibleExpandedCategory} onToggle={(label) => setExpandedCategory(visibleExpandedCategory === label ? null : label)} /> : <p className="muted">{onlyFavorites ? m.services.noFavorites : search ? m.services.noResults : m.services.empty}</p>
      : <div className="card list">{renderServices(shown)}{shown.length === 0 && <p className="muted">{onlyFavorites ? m.services.noFavorites : !limit && search ? m.services.noResults : m.services.empty}</p>}</div>}
  </>);
}
export function ServicesPage() {
  const { m } = useClientMessages();
  return <section className="page"><h2>{m.services.pageTitle}</h2><ServiceList /></section>;
}
