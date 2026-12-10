import { useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { assetUrl, type Ctx } from '../lib/tenant';
import { isAutoBusiness } from '../lib/businessTypes';
import { owner } from '../lib/api';
import { money, telHref } from '../lib/format';
import { Arrow, ArrowRight, Calendar, Car, Clock, Download, Grid, Phone, Photo, Pin, Tag, Wrench } from '../lib/icons';
import { Reveal } from '../components/Reveal';
import { TenantImage } from '../components/TenantImage';
import { ServiceList } from './ServiceList';
import { useServices } from '../lib/useServices';
import { useClientMessages } from '../lib/clientLocale';
import '../lib/install';   // ловит событие установки с самого запуска
export function Home() {
  const { b, openBooking, onHeroReady } = useOutletContext<Ctx>(); const services = useServices(b);
  const { m, locale } = useClientMessages();
  const [reviewsShown, setReviewsShown] = useState(6);
  const [reviewsInRange, setReviewsInRange] = useState(false);
  const reviewsSectionRef = useRef<HTMLDivElement>(null);
  const [photo, setPhoto] = useState<number | null>(null);
  const [touchX, setTouchX] = useState<number | null>(null);
  const isAuto = isAutoBusiness(b.business_type);
  const reviews = useQuery({ queryKey: ['public-reviews', b.slug], queryFn: () => owner.publicReviews(b.slug), staleTime: 5 * 60_000, enabled: reviewsInRange });
  const ranges = [...new Set(Object.values(b.hours).filter(Boolean).map((h) => `${h![0]}–${h![1]}`))];
  // «Маршрут» открывает 2ГИС: по ссылке владельца, а без неё по поиску адреса.
  const routeHref = b.route_url && /^https:\/\//.test(b.route_url) ? b.route_url : `https://2gis.ru/search/${encodeURIComponent(b.address)}`;
  const minPrice = services.length ? Math.min(...services.map((x) => x.price)) : null;
  const gallery = b.gallery ?? [];
  const closePhoto = () => setPhoto(null);
  const prevPhoto = () => setPhoto((i) => (i === null ? i : (i - 1 + gallery.length) % gallery.length));
  const nextPhoto = () => setPhoto((i) => (i === null ? i : (i + 1) % gallery.length));
  useEffect(() => {
    const node = reviewsSectionRef.current;
    if (!node || !('IntersectionObserver' in window)) {
      setReviewsInRange(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setReviewsInRange(true);
        observer.disconnect();
      }
    }, { rootMargin: '600px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (photo === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPhoto(null);
      if (e.key === 'ArrowLeft') setPhoto((i) => (i === null ? i : (i - 1 + gallery.length) % gallery.length));
      if (e.key === 'ArrowRight') setPhoto((i) => (i === null ? i : (i + 1) % gallery.length));
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prevOverflow; window.removeEventListener('keydown', onKey); };
  }, [photo, gallery.length]);
  return (<div className="page">
    <div className="hero">
      <TenantImage className="hero-image" src={assetUrl(b.slug, b.images.hero)} alt="" aria-hidden="true" width={1600} height={900} sizes="100vw" priority fetchPriority="high" fit="cover" onLoad={onHeroReady} />
      <button className="glass-btn" onClick={() => openBooking()}><b>{m.home.book}</b><Arrow /></button></div>
    <div className="namerow"><div><h1>{b.name}</h1><p className="muted">{b.description}</p></div>
      <button className="round" aria-label={m.home.book} onClick={() => openBooking()}><Arrow /></button></div>
    <div className="tiles3">
      <div className="card tile"><div className="row"><Wrench /><b className="big">{services.length}</b></div><span className="muted small">{m.home.serviceCount(services.length)}</span></div>
      <div className="card tile"><div className="row"><Photo /><b className="big">{b.resources.length}</b></div><span className="muted small">{isAuto ? m.home.resourceCountAuto(b.resources.length) : m.home.resourceCountOther(b.resources.length)}</span></div>
      <div className="card tile"><div className="row"><Tag /><b className="big">{minPrice === null ? '—' : `${m.common.from}${money(minPrice, b.currency)}`}</b></div><span className="muted small">{minPrice === null ? m.home.noServicesYet : m.home.startingPrice}</span></div></div>
    <div className="cols">
      <Reveal className="col-side"><h2>{m.home.bookOnline}</h2>
        <div className="card promo">{isAuto ? <Car className="car" /> : <Calendar className="car" />}<h3>{b.cards.booking.title}</h3><p className="muted">{b.cards.booking.text}</p>
          <button className="btn" onClick={() => openBooking()}>{m.home.chooseDateTime} <Arrow /></button></div>
        <div className="card col"><div className="row"><span className="ico accent"><Grid /></span><div><b>{b.cards.catalog.title}</b><p className="muted small">{b.cards.catalog.text}</p></div></div>
          <Link className="btn ghost" to={`/s/${b.slug}/services`}>{m.home.catalog} <Arrow size={16} /></Link></div>
        <div className="card col"><div className="row"><Pin /><b>{b.address}</b></div>
          <div className="row"><Clock /><div>{ranges.length === 1 ? <b>{ranges[0]}</b> : <b>{m.home.schedule}</b>}<p className="muted small">{m.home.hours}</p></div></div>
          <div className="row"><a className="btn ghost inline" href={routeHref} target="_blank" rel="noreferrer">{m.home.route} <Arrow size={16} /></a>
            <a className="icon-btn big-btn" href={telHref(b.phone)} aria-label={m.home.contact}><Phone /></a></div></div></Reveal>
      <Reveal className="col-main"><div className="row between"><h2>{m.home.servicesTitle}</h2><Link className="muted" to={`/s/${b.slug}/services`}>{m.home.allServices} <ArrowRight size={16} /></Link></div><ServiceList limit={4} />
        <div ref={reviewsSectionRef}>{(() => {
          const raw = reviews.data ?? [];
          const safe = raw
            .filter((r) => Number.isFinite(r.rating) && r.rating >= 1 && r.rating <= 5)
            .map((r) => ({ ...r, rating: Math.round(r.rating), comment: (r.comment || '').trim().slice(0, 500) }));
          const shown = safe.slice(0, reviewsShown);
          if (!safe.length) return null;
          const canMore = safe.length > shown.length;
          return <>
            <h2 style={{ marginTop: 24 }}>{m.home.reviewsTitle}</h2>
            <div className="review-list">{shown.map((r,i)=><article className="card col" key={`${r.created_at}-${i}-${r.rating}`}>
              <span aria-label={m.home.ratingAria(r.rating)}>{'★'.repeat(r.rating)}{'☆'.repeat(5-r.rating)}</span>
              {r.comment && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.comment}</p>}
              <span className="muted small">{m.home.clientReview}</span>
            </article>)}</div>
            {canMore && <button className="btn ghost" style={{ marginTop: 10 }} onClick={() => setReviewsShown((n) => n + 6)}>{locale === 'kk' ? 'Тағы көрсету' : 'Показать ещё'}</button>}
          </>;
        })()}</div>
        {gallery.length > 0 && <><h2 style={{ marginTop: 24 }}>{m.home.galleryTitle}</h2>
          <div className="gallery">{gallery.map((g, i) => <figure key={g.image}>
            <button type="button" className="shot-btn" onClick={() => setPhoto(i)} aria-label={locale === 'kk' ? `Фотосуретті ашу: ${g.caption || i + 1}` : `Открыть фото: ${g.caption || i + 1}`}>
              <TenantImage
                className="shot"
                src={assetUrl(b.slug, g.image)}
                alt={g.caption || (locale === 'kk' ? 'Студия жұмысының фотосы' : 'Фото работы студии')}
                width={480}
                height={300}
                sizes="(max-width: 699px) calc(100vw - 32px), (max-width: 999px) calc(50vw - 24px), 480px"
              />
              <span className="shot-zoom" aria-hidden="true">⤢</span>
            </button>
            {g.caption && <figcaption>{g.caption}</figcaption>}
          </figure>)}</div></>}</Reveal></div>
    {photo !== null && gallery[photo] && <div className="lightbox" role="dialog" aria-modal="true" aria-label={locale === 'kk' ? 'Фотосуретті көру' : 'Просмотр фото'} onClick={(e) => { if (e.target === e.currentTarget) closePhoto(); }}>
      <div className="lightbox-top">
        <span className="lightbox-count">{photo + 1} / {gallery.length}</span>
        <button type="button" className="lightbox-close" onClick={closePhoto} aria-label={locale === 'kk' ? 'Жабу' : 'Закрыть'}>✕</button>
      </div>
      <div className="lightbox-body"
        onTouchStart={(e) => setTouchX(e.touches[0]?.clientX ?? null)}
        onTouchEnd={(e) => {
          if (touchX === null) return;
          const dx = (e.changedTouches[0]?.clientX ?? touchX) - touchX;
          if (Math.abs(dx) > 40) { if (dx > 0) prevPhoto(); else nextPhoto(); }
          setTouchX(null);
        }}>
        <button type="button" className="lightbox-nav" onClick={prevPhoto} aria-label={locale === 'kk' ? 'Алдыңғы фото' : 'Предыдущее фото'}>‹</button>
        <figure className="lightbox-figure">
          <TenantImage className="lightbox-img" src={assetUrl(b.slug, gallery[photo]!.image)} alt={gallery[photo]!.caption || (locale === 'kk' ? 'Студия жұмысының фотосы' : 'Фото работы студии')} width={2000} height={1400} sizes="100vw" priority />
          {gallery[photo]!.caption && <figcaption className="lightbox-caption">{gallery[photo]!.caption}</figcaption>}
        </figure>
        <button type="button" className="lightbox-nav" onClick={nextPhoto} aria-label={locale === 'kk' ? 'Келесі фото' : 'Следующее фото'}>›</button>
      </div>
      <div className="lightbox-actions-mobile">
        <button type="button" className="btn ghost" onClick={prevPhoto}>{locale === 'kk' ? 'Алдыңғы' : 'Назад'}</button>
        <button type="button" className="btn ghost" onClick={nextPhoto}>{locale === 'kk' ? 'Келесі' : 'Далее'}</button>
      </div>
    </div>}
    <Reveal className="install-block"><div className="card install"><div className="row"><TenantImage src={assetUrl(b.slug, b.images.logo)} alt="" width={48} height={48} sizes="48px" /><div><b>{b.short_name}</b><p className="muted small">{m.home.appTitle}</p></div></div>
      <h2 className="xl">{b.cards.install.title}</h2><p className="muted">{b.cards.install.text}</p>
      <Link className="btn" to={`/s/${b.slug}/install`}><Download /> {m.home.install} <ArrowRight /></Link>
      <p className="muted small">{m.home.installFree}</p></div></Reveal>
    <footer className="row between muted" style={{ padding: '16px 0' }}><span>{b.short_name} · <Link to={`/s/${b.slug}/owner`}>{m.home.ownerLogin}</Link></span><a href={telHref(b.phone)}>{m.home.contact} <Arrow size={14} /></a></footer>
  </div>);
}
