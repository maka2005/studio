import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useOutletContext } from 'react-router-dom';
import { formatInTimeZone } from 'date-fns-tz';
import type { Business, Ctx } from '../lib/tenant';
import type { ClientMessages } from '../lib/clientLocale';
import {
  cancelBooking, getBookings, readWaitlist, submitReview,
  type MyBooking as BookingRow, type WaitlistItem,
} from '../lib/api';
import { money, telHref } from '../lib/format';
import { allTokens, allWaitlistTokens, saveToken } from '../lib/tokens';
import { publicUrl } from '../lib/publicUrl';
import { Calendar, Check, Copy, Phone, Close } from '../lib/icons';
import { CustomerTelegramOptIn } from '../components/CustomerTelegramOptIn';
import { PushOptIn } from '../components/PushOptIn';
import { ReschedulePicker } from '../components/ReschedulePicker';
import { LoadingScreen } from '../components/LoadingScreen';
import { isAutoBusiness } from '../lib/businessTypes';
import { clientDateLocale, clientErrText, useClientMessages } from '../lib/clientLocale';

// Токен берётся из приватной ссылки (#t=...) либо из хранилища этого устройства. Фрагмент не уходит на сервер.
function readToken(slug: string): string | null {
  const url = new URL(window.location.href);
  const fromHash = /(?:^|[?&#])t=([0-9a-zA-Z_-]{12,})(?:[&#]|$)/.exec(url.hash.slice(1))?.[1] ?? null;
  const token = url.searchParams.get('t') ?? fromHash;
  if (token) {
    saveToken(slug, token);
    url.searchParams.delete('t');
    url.hash = '';
    window.history.replaceState(null, '', `${url.pathname}${url.search}`);
  }
  return token;
}

type Tab = 'bookings' | 'archive' | 'waitlist';

/** Активными считаем только будущие подтверждённые записи. Остальное — архив. */
function isActiveBooking(row: BookingRow): boolean {
  return row.status === 'booked' && new Date(row.starts_at).getTime() > Date.now();
}

/** Все услуги одного визита делят токен; настройки уведомлений показываем один раз. */
function visitFlags(rows: BookingRow[]): { index: number; total: number; first: boolean }[] {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.token, (totals.get(row.token) ?? 0) + 1);
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const index = seen.get(row.token) ?? 0;
    seen.set(row.token, index + 1);
    return { index: index + 1, total: totals.get(row.token) ?? 1, first: index === 0 };
  });
}

export function MyBooking() {
  const { b, openBooking } = useOutletContext<Ctx>();
  const { locale, m } = useClientMessages();
  const qc = useQueryClient();
  const [activeToken] = useState(() => readToken(b.slug));
  const [tab, setTab] = useState<Tab>('bookings');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);
  const [action] = useState(() => new URLSearchParams(window.location.search).get('a'));
  const [actionBookingId] = useState(() => new URLSearchParams(window.location.search).get('bookingId'));
  const actionHandled = useRef(false);
  const [archiveShown, setArchiveShown] = useState(20);

  const tokens = allTokens(b.slug);
  const bookingsQ = useQuery({
    queryKey: ['my-bookings', b.slug, tokens.join(',')],
    queryFn: () => getBookings(tokens),
    enabled: tokens.length > 0,
  });
  const bookings = useMemo(() => bookingsQ.data ?? [], [bookingsQ.data]);
  const activeBookings = useMemo(() => bookings.filter(isActiveBooking), [bookings]);
  const archiveBookings = useMemo(() => bookings.filter((row) => !isActiveBooking(row)), [bookings]);
  const activeFlags = useMemo(() => visitFlags(activeBookings), [activeBookings]);
  const archiveFlags = useMemo(() => visitFlags(archiveBookings), [archiveBookings]);
  // Все услуги одного визита имеют общий token. Готовность автомобиля —
  // окончание последней услуги визита, а не первой записи в списке.
  const visitReadyAt = useMemo(() => {
    const ends = new Map<string, string>();
    for (const row of bookings) {
      const current = ends.get(row.token);
      if (!current || Date.parse(row.ends_at) > Date.parse(current)) ends.set(row.token, row.ends_at);
    }
    return ends;
  }, [bookings]);

  const waitlistTokens = allWaitlistTokens(b.slug);
  const waitlistQ = useQuery({
    queryKey: ['my-waitlist', b.slug, waitlistTokens.join(',')],
    queryFn: async () => {
      const rows = await Promise.all(waitlistTokens.map(async (token) => {
        try {
          const result = await readWaitlist(token);
          return result.item ? { token, item: result.item } : null;
        } catch { return null; }
      }));
      return rows.filter((row): row is { token: string; item: WaitlistItem } => !!row);
    },
    enabled: tab === 'waitlist' && waitlistTokens.length > 0,
  });

  // Telegram-кнопки: ?a=cancel / ?a=reschedule открывают действие и чистят URL без перезагрузки.
  useEffect(() => {
    if (!action || actionHandled.current || bookingsQ.isPending) return;
    actionHandled.current = true;
    const tokenBookings = activeToken ? activeBookings.filter((row) => row.token === activeToken) : activeBookings;
    const target = actionBookingId
      ? tokenBookings.find((row) => row.id === actionBookingId)
      : tokenBookings[0];
    if (target && action === 'cancel' && target.can_cancel) setConfirmId(target.id);
    if (target && action === 'reschedule' && target.can_reschedule) setRescheduleId(target.id);
    const url = new URL(window.location.href);
    url.searchParams.delete('a');
    url.searchParams.delete('bookingId');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [action, actionBookingId, bookingsQ.isPending, activeBookings, activeToken]);

  const dayFmt = (day: string) => formatInTimeZone(new Date(`${day}T12:00:00Z`), 'UTC', 'd MMMM yyyy', { locale: clientDateLocale(locale) });
  const showBookings = tokens.length > 0 || bookings.length > 0;

  return (
    <section className="page my-booking-page">
      <h2>{m.my.title}</h2>
      <div className="tabs2" role="tablist" aria-label={m.my.title}>
        <button role="tab" aria-selected={tab === 'bookings'} onClick={() => setTab('bookings')}>{m.my.tabs.bookings}</button>
        <button role="tab" aria-selected={tab === 'archive'} onClick={() => setTab('archive')}>{m.my.tabs.archive}</button>
        <button role="tab" aria-selected={tab === 'waitlist'} onClick={() => setTab('waitlist')}>{m.my.tabs.waitlist}</button>
      </div>

      {tab === 'bookings' && (() => {
        if (!showBookings) return <section>
          <p className="muted">{m.my.empty}</p>
          <button className="btn" onClick={() => openBooking()}>{m.my.chooseService}</button>
        </section>;
        if (bookingsQ.isPending) return <LoadingScreen label={m.my.loading} compact />;
        if (bookingsQ.isError) return <p className="err">{m.my.loadError} <button className="link" onClick={() => void bookingsQ.refetch()}>{m.common.retry}</button></p>;
        if (!activeBookings.length) return <><p className="muted">{m.my.empty}</p><button className="btn" onClick={() => openBooking()}>{m.my.chooseService}</button></>;
        return activeBookings.map((row, index) => (
          <BookingCard key={row.id} b={b} d={row} readyAt={visitReadyAt.get(row.token) ?? row.ends_at} m={m} index={activeFlags[index]!.index} total={activeFlags[index]!.total}
          showVisitNotifications={activeFlags[index]!.first} archived={false}
            openBooking={openBooking}
            confirming={confirmId === row.id} rescheduling={rescheduleId === row.id}
            onConfirm={(id) => setConfirmId(id)} onReschedule={(id) => setRescheduleId(id)}
            onChanged={() => void qc.invalidateQueries({ queryKey: ['my-bookings', b.slug] })} />
        ));
      })()}

      {tab === 'archive' && (() => {
        if (!showBookings) return <p className="muted">{m.my.archiveEmpty}</p>;
        if (bookingsQ.isPending) return <LoadingScreen label={m.my.loading} compact />;
        if (bookingsQ.isError) return <p className="err">{m.my.loadError} <button className="link" onClick={() => void bookingsQ.refetch()}>{m.common.retry}</button></p>;
        if (!archiveBookings.length) return <p className="muted">{m.my.archiveEmpty}</p>;
        const shown = archiveBookings.slice(0, archiveShown);
        return <>
          {shown.map((row, index) => (
            <BookingCard key={row.id} b={b} d={row} readyAt={visitReadyAt.get(row.token) ?? row.ends_at} m={m} index={archiveFlags[index]!.index} total={archiveFlags[index]!.total}
            showVisitNotifications={archiveFlags[index]!.first} archived
              openBooking={openBooking}
              confirming={false} rescheduling={false}
              onConfirm={() => {}} onReschedule={() => {}}
              onChanged={() => void qc.invalidateQueries({ queryKey: ['my-bookings', b.slug] })} />
          ))}
          {archiveBookings.length > shown.length && (
            <button className="btn ghost" onClick={() => setArchiveShown((n) => n + 20)}>
              {locale === 'kk' ? `Тағы көрсету (${archiveBookings.length - shown.length})` : `Показать ещё (${archiveBookings.length - shown.length})`}
            </button>
          )}
        </>;
      })()}

      {tab === 'waitlist' && (() => {
        if (!waitlistTokens.length) return <p className="muted">{m.my.waitlistEmpty}</p>;
        if (waitlistQ.isPending) return <LoadingScreen label={m.waitlist.loading} compact />;
        if (waitlistQ.isError) return <p className="err">{clientErrText(waitlistQ.error, m.errors)} <button className="link" onClick={() => void waitlistQ.refetch()}>{m.common.retry}</button></p>;
        if (!waitlistQ.data?.length) return <p className="muted">{m.my.waitlistEmpty}</p>;
        return waitlistQ.data.map(({ token, item }) => (
          <div className="card col" key={item.id}>
            <div className="kv"><span className="muted">{m.waitlist.serviceLabel}</span><b>{item.service_name}</b></div>
            <div className="kv"><span className="muted">{m.waitlist.dayLabel}</span><b>{dayFmt(item.preferred_day)}</b></div>
            <div className="kv"><span className="muted">{m.waitlist.statusLabel}</span><b>{(m.waitlist.statuses as Record<string, string>)[item.status] ?? item.status}</b></div>
            {item.offer && <p className="note" role="status">{m.waitlist.offerTitle}: {formatInTimeZone(new Date(item.offer.slot), b.timezone, "d MMMM 'в' HH:mm", { locale: clientDateLocale(locale) })}</p>}
            <Link className="btn ghost" to={`/s/${b.slug}/waitlist#t=${token}`}>{m.my.waitlistOpen}</Link>
          </div>
        ));
      })()}
    </section>
  );
}

function BookingCard({ b, d, readyAt, m, index, total, showVisitNotifications, archived = false, openBooking, confirming, rescheduling, onConfirm, onReschedule, onChanged }: {
  b: Business; d: BookingRow; readyAt: string; m: ClientMessages; index: number; total: number; showVisitNotifications: boolean; archived?: boolean;
  openBooking: (service?: string) => void; confirming: boolean; rescheduling: boolean;
  onConfirm: (id: string | null) => void; onReschedule: (id: string | null) => void; onChanged: () => void;
}) {
  const { locale } = useClientMessages();
  const qc = useQueryClient();
  const [note, setNote] = useState<string | null>(null);
  const [rating, setRating] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const [reviewSaved, setReviewSaved] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const isAuto = isAutoBusiness(b.business_type);
  const f = (s: string, p: string) => formatInTimeZone(new Date(s), b.timezone, p, { locale: clientDateLocale(locale) });
  const z = (s: string) => new Date(s).toISOString().replace(/[-:]|\.\d{3}/g, '');

  const cancel = useMutation({
    mutationFn: () => cancelBooking(d.token, d.id),
    onSuccess: () => { onConfirm(null); setNote(null); onChanged(); void qc.invalidateQueries({ queryKey: ['my-bookings', b.slug] }); },
  });
  const review = useMutation({
    mutationFn: () => submitReview(d.token, rating, reviewText),
    onSuccess: () => { setReviewSaved(true); setReviewError(null); onChanged(); },
    onError: (e: Error) => {
      const code = Object.keys(m.errors).find((c) => e.message.includes(c));
      setReviewError(code ? m.errors[code]! : clientErrText(e, m.errors));
    },
  });

  const download = () => {
    const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//${b.slug}//ru\r\nBEGIN:VEVENT\r\nUID:${d.id}@${b.slug}\r\nDTSTAMP:${z(new Date().toISOString())}\r\nDTSTART:${z(d.starts_at)}\r\nDTEND:${z(d.ends_at)}\r\nSUMMARY:${b.name}: ${d.service_name}\r\nLOCATION:${b.address}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'booking.ics'; a.click(); URL.revokeObjectURL(url);
    setNote(m.my.calendarNote);
  };
  const copy = async () => {
    const link = publicUrl(`/s/${b.slug}/booking#t=${d.token}`);
    try { await navigator.clipboard.writeText(link); setNote(m.my.linkCopied); }
    catch { setNote(m.my.linkFailed(link)); }
  };

  return (
    <div className="card status booking-card">
      <div className="booking-card__eyebrow">
        <div className="booking-card__identity">
          {total > 1 && <span className="booking-card__sequence">{m.my.visit} {index} / {total}</span>}
          <span className="booking-card__business">{b.short_name}</span>
        </div>
        <span className="booking-card__state"><Check size={15} aria-hidden="true" />{d.status === 'arrived' && !isAuto ? locale === 'kk' ? 'Клиент келді' : 'Клиент пришёл' : (m.my.status as Record<string, string>)[d.status] ?? d.status}</span>
      </div>
      <div className="booking-card__schedule"><Calendar size={16} aria-hidden="true" /><time>{f(d.starts_at, "d MMMM 'в' HH:mm")}</time></div>
      <h3 className="booking-card__service">{d.service_name}</h3>
      <div className="booking-card__facts">
        <div className="booking-card__fact"><span className="muted">{m.my.cost}</span><b>{money(d.price_cents / 100, b.currency)}</b></div>
        <div className="booking-card__fact"><span className="muted">{isAuto ? m.my.readyAuto : m.my.readyOther}</span><b>{f(isAuto ? readyAt : d.ends_at, "d MMMM 'в' HH:mm")}</b></div>
      </div>
      {isAuto ? <p><b>{d.car}</b></p> : d.car && d.car !== 'Без пожеланий' ? <p className="muted">Пожелания: {d.car}</p> : null}
      <p className="muted booking-card__address">{b.address}</p>

      {!archived && showVisitNotifications && b.client_telegram_enabled && d.status === 'booked' && new Date(d.starts_at).getTime() > Date.now()
        && <CustomerTelegramOptIn slug={b.slug} token={d.token} />}
      <a className="card contact booking-card__contact" href={telHref(b.phone)}>
        <span className="ico accent" style={{ width: 52, height: 52 }}><Phone /></span>
        <span><b>{m.my.contact}</b><br /><span className="muted small">{b.phone}</span></span>
      </a>
      <div className="acts booking-card__quick-actions">
        <button className="act" onClick={() => void copy()}><span className="ico"><Copy size={16} /></span>{m.my.link}</button>
        <button className="act" disabled={d.status === 'cancelled'} onClick={download}><span className="ico"><Calendar size={16} /></span>{m.my.calendar}</button>
        {!archived && showVisitNotifications && d.status === 'booked' && new Date(d.starts_at).getTime() > Date.now()
          && <PushOptIn token={d.token} kind="booking" compact onNotice={setNote} />}
      </div>
      {!archived && showVisitNotifications && d.status === 'booked' && new Date(d.starts_at).getTime() > Date.now()
        && <p className="muted small">{m.push.beta}</p>}
      {note && <p className="note" role="status">{note}</p>}

      {(d.status === 'done' || d.status === 'cancelled') && <button className="btn ghost" onClick={() => openBooking(d.service_id)}>{m.my.bookAgain}</button>}
      {d.status === 'done' && new Date(d.starts_at).getTime() > Date.now() && <p className="muted small">{m.my.reviewLater}</p>}
      {d.status === 'done' && new Date(d.starts_at).getTime() <= Date.now() && !d.reviewed && !reviewSaved && <div className="card col">
        <b>{m.my.reviewTitle}</b>
        <div className="row" role="group" aria-label={m.my.reviewTitle}>
          {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-pressed={rating === n} aria-label={m.my.ratingAria(n)} className="chip" onClick={() => setRating(n)}>{n} ★</button>)}
        </div>
        <textarea className="field" aria-label={m.my.reviewPlaceholder} maxLength={1000} rows={3} placeholder={m.my.reviewPlaceholder} value={reviewText} onChange={(e) => setReviewText(e.target.value)} />
        {reviewError && <p className="err small" role="alert">{reviewError}</p>}
        <button className="btn" disabled={rating === 0 || review.isPending} onClick={() => review.mutate()}>{review.isPending ? m.my.reviewSending : m.my.reviewSubmit}</button>
      </div>}
      {(d.reviewed || reviewSaved) && <p className="note" role="status">{m.my.thanks}</p>}

      {!archived && d.status === 'booked' && d.reschedule_hours > 0 && (
        <button className="btn booking-action booking-action-primary" disabled={!d.can_reschedule || rescheduling}
          title={d.can_reschedule ? undefined : m.my.rescheduleHint(d.reschedule_hours)}
          onClick={() => onReschedule(d.id)}><Calendar size={18} />{m.my.reschedule}</button>
      )}
      {!archived && rescheduling && <ReschedulePicker b={b} token={d.token} bookingId={d.id} serviceId={d.service_id} serviceName={d.service_name}
        currentStart={d.starts_at} rescheduleHours={d.reschedule_hours ?? 0}
        onClose={() => onReschedule(null)}
        onDone={() => {
          onReschedule(null); setNote(m.reschedule.success); onChanged();
          void qc.invalidateQueries({ queryKey: ['my-bookings', b.slug] });
        }} />}
      {!archived && d.can_cancel && (confirming
        ? <button className="btn booking-action booking-action-confirm" disabled={cancel.isPending} onClick={() => cancel.mutate()}><Close size={17} />{cancel.isPending ? m.my.cancelling : m.my.cancelConfirm}</button>
        : <button className="btn booking-action booking-action-cancel" onClick={() => onConfirm(d.id)}><Close size={17} />{m.my.cancel}</button>)}
      {!archived && !d.can_cancel && d.status === 'booked' && <p className="muted small">{m.my.cancelHint(d.cancel_hours ?? 24, b.phone)}</p>}
      {!archived && !d.can_reschedule && d.status === 'booked' && d.reschedule_hours > 0 && <p className="muted small">{m.my.rescheduleHint(d.reschedule_hours)}</p>}
      {!archived && cancel.isError && <p className="err">{m.my.cancelError}</p>}
    </div>
  );
}
