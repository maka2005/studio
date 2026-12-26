import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { ru } from 'date-fns/locale'
import { fetchServices, fetchSlots, owner, type OwnerBooking, type OwnerCustomerMatch } from '../../lib/api'
import { money, telHref } from '../../lib/format'
import { isFullPhone, maskPhone, PHONE_PLACEHOLDER } from '../../lib/phone'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import type { Business } from '../../lib/tenant'
import { businessTerms, isAutoBusiness, resourceTerm } from '../../lib/businessTypes'
import { Sheet } from '../../components/Sheet'
import { Err, FormErrorSummary, MoreMenu, type OwnerFormIssue } from './shared';
import { STATUS, fmtT, today, useAct } from './shared.logic';
import { formMoneyCents } from '../../lib/formValues';

export function Bookings({ b, role = 'owner' }: { b: Business; role?: 'owner'|'manager'|'staff' }) {
  const terms = businessTerms(b.business_type)
  const qc = useQueryClient()
  const [mode, setMode] = useState<'day' | 'week'>('day')
  const [day, setDay] = useState(today(b))
  const [sel, setSel] = useState<OwnerBooking | null>(null)
  const [add, setAdd] = useState(false)
  const [block, setBlock] = useState(false)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [statusFilter, setStatusFilter] = useState('all')
  const [resourceFilter, setResourceFilter] = useState('all')
  const resources = useQuery({ queryKey: ['owner','resources',b.slug], queryFn: () => owner.resources(b.slug) })
  const shiftDay = (date: string, amount: number) =>
    new Date(Date.parse(`${date}T12:00:00Z`) + amount * 864e5).toISOString().slice(0, 10)
  const weekDays = Array.from({ length: 7 }, (_, i) =>
    shiftDay(day, i),
  )
  const to = mode === 'day' ? day : weekDays[6]!
  const list = useQuery({
    queryKey: ['owner', 'bookings', b.slug, day, to],
    queryFn: () => role === 'staff' ? owner.staffBookings(b.slug, day, to) : owner.bookingsAll(b.slug, day, to),
  })
  const stats = useQuery({
    queryKey: ['owner', 'stats', b.slug, day, to],
    queryFn: () => owner.stats(b.slug, day, to),
    enabled: role !== 'staff',
  })
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['owner', 'bookings', b.slug] })
    void qc.invalidateQueries({ queryKey: ['owner', 'stats', b.slug] })
    void qc.invalidateQueries({ queryKey: ['owner', 'report-bookings', b.slug] })
    void qc.invalidateQueries({ queryKey: ['slots', b.slug] })
  }
  const visible = (list.data ?? []).filter((x) => {
    const q = debouncedSearch.trim().toLocaleLowerCase('ru')
    const matchesSearch = !q || [x.customer_name, x.customer_phone, x.car, x.service_name, x.resource_name]
      .some((value) => value.toLocaleLowerCase('ru').includes(q))
    return matchesSearch && (statusFilter === 'all' || x.status === statusFilter) && (resourceFilter === 'all' || x.resource_name === resources.data?.find((r) => r.id === resourceFilter)?.name)
  })
  return (
    <>
      <div className="admin-toolbar">
        <div className="admin-view-switch" role="group" aria-label="Период расписания">
          <button className={`chip mini ${mode === 'day' ? 'sel' : ''}`} onClick={() => setMode('day')}>День</button>
          <button className={`chip mini ${mode === 'week' ? 'sel' : ''}`} onClick={() => setMode('week')}>Неделя</button>
        </div>
        <div className="admin-date-controls">
          <button className="admin-icon-button" aria-label="Предыдущий период" onClick={() => setDay(shiftDay(day, mode === 'day' ? -1 : -7))}>‹</button>
          <input aria-label="Дата расписания" className="field admin-date" type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button className="admin-icon-button" aria-label="Следующий период" onClick={() => setDay(shiftDay(day, mode === 'day' ? 1 : 7))}>›</button>
          <button className="btn ghost mini" onClick={() => setDay(today(b))}>Сегодня</button>
        </div>
        <button className="btn ghost mini admin-refresh" onClick={refresh} disabled={list.isFetching || stats.isFetching}>
          {list.isFetching || stats.isFetching ? 'Обновляем…' : 'Обновить'}
        </button>
      </div>
      {role !== 'staff' && stats.data && (
        <>
          <p className="muted small admin-section-caption">Сводка за {mode === 'day' ? 'день' : 'неделю'}</p>
          <div className="stats admin-stats">
            <div className="card admin-stat"><span className="muted small">Записи</span><b>{stats.data.visits}</b></div>
            <div className="card admin-stat"><span className="muted small">Завершено</span><b>{stats.data.done}</b></div>
            <div className="card admin-stat"><span className="muted small">Получено</span><b>{money(Number(stats.data.received_cents) / 100, b.currency)}</b></div>
            <div className="card admin-stat"><span className="muted small">К оплате</span><b>{money(Number(stats.data.expected_cents) / 100, b.currency)}</b></div>
          </div>
        </>
      )}
      {role !== 'staff' && stats.isError && <p className="err small">Статистика недоступна.</p>}
      {role !== 'staff' && <div className="admin-actions">
        <button className="btn mini" onClick={() => setAdd(true)}>
          + Запись
        </button>
        <button className="btn ghost mini" onClick={() => setBlock(true)}>
          Заблокировать {isAutoBusiness(b.business_type) ? 'пост' : terms.resource}
        </button>
      </div>}
      <div className="admin-list-heading">
        <div><h2>Записи</h2><span className="muted small">{visible.length} из {list.data?.length ?? 0}</span></div>
        <div className="admin-filters">
          <input className="field admin-search" aria-label="Поиск записей" placeholder={isAutoBusiness(b.business_type) ? 'Клиент, телефон, авто…' : 'Клиент, телефон, услуга…'} value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="field admin-status-filter" aria-label="Фильтр по статусу" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">Все статусы</option>
            <option value="booked">Записаны</option>
            <option value="arrived">Приняты</option>
            <option value="done">Завершены</option>
            <option value="cancelled">Отменены</option>
          </select>
          <select className="field admin-status-filter" aria-label={`Фильтр по ${resourceTerm(b.business_type)}`} value={resourceFilter} onChange={(e) => setResourceFilter(e.target.value)}><option value="all">Все {terms.resourcePlural}</option>{resources.data?.map((r)=><option key={r.id} value={r.id}>{r.name}</option>)}</select>
        </div>
      </div>
      {list.isPending ? (
        <p className="muted">Загрузка…</p>
      ) : list.isError ? (
        <p className="err">
          Не удалось загрузить записи.{' '}
          <button className="link" onClick={() => list.refetch()}>
            Повторить
          </button>
        </p>
      ) : visible.length === 0 ? (
        <div className="admin-empty">
          <span className="admin-empty-icon">✓</span>
          <b>{list.data.length === 0 ? 'На этот период записей пока нет' : 'По вашему запросу ничего не найдено'}</b>
          <p className="muted small">{list.data.length === 0 ? 'Новые записи появятся здесь автоматически.' : 'Попробуйте изменить запрос или очистить фильтры.'}</p>
          {(search || statusFilter !== 'all' || resourceFilter !== 'all') && <button className="link" onClick={() => { setSearch(''); setStatusFilter('all'); setResourceFilter('all') }}>Очистить фильтры</button>}
          {list.data.length === 0 && role !== 'staff' && <button className="btn mini" onClick={() => setAdd(true)}>Создать запись</button>}
        </div>
      ) : mode === 'week' ? (
        <div className="week-calendar">
          {weekDays.map((iso) => {
            const entries = visible.filter((x) => fmtT(b, x.starts_at, 'yyyy-MM-dd') === iso)
            return <section className="week-day" key={iso}>
              <h3>{formatInTimeZone(new Date(`${iso}T12:00:00Z`), b.timezone, 'EEEE, d MMMM', { locale: ru })}<span>{entries.length}</span></h3>
              {entries.length === 0 ? <p className="muted small">Записей нет</p> : entries.map((x) => (
                <button key={x.id} className={`card bk admin-booking status-${x.status}`} onClick={() => setSel(x)}>
                  <span className="row between"><b>{fmtT(b, x.starts_at, 'HH:mm')}</b><span className="pill">{STATUS[x.status] ?? x.status}</span></span>
                  <span>{x.service_name} · {x.resource_name}</span>
                  <span className="muted small">{isAutoBusiness(b.business_type) && x.car ? `${x.car} · ` : ''}{!isAutoBusiness(b.business_type) && x.car && x.car !== 'Без пожеланий' ? `Пожелания: ${x.car} · ` : ''}{x.customer_name} · {x.customer_phone}</span>
                  {role !== 'staff' && <span className="muted small">{money(x.price_cents / 100, b.currency)} · оплачено {money(x.paid_cents / 100, b.currency)}</span>}
                </button>
              ))}
            </section>
          })}
        </div>
      ) : (
        visible.map((x) => (
          <button key={x.id} className={`card bk admin-booking status-${x.status}`} onClick={() => setSel(x)}>
            <span className="row between">
              <b>{fmtT(b, x.starts_at, 'd MMM, HH:mm')}</b>
              <span className="pill">{STATUS[x.status] ?? x.status}</span>
            </span>
            <span>
              {x.service_name} · {x.resource_name}
            </span>
            {role !== 'staff' && <span className="muted small">
              {isAutoBusiness(b.business_type) && x.car ? `${x.car} · ` : ''}{!isAutoBusiness(b.business_type) && x.car && x.car !== 'Без пожеланий' ? `Пожелания: ${x.car} · ` : ''}{x.customer_name} · {x.customer_phone}
            </span>}
            <span className="muted small">
              {money(x.price_cents / 100, b.currency)} · оплачено{' '}
              {money(x.paid_cents / 100, b.currency)}
            </span>
          </button>
        ))
      )}
      {sel && <Actions b={b} bk={sel} role={role??undefined} onClose={() => setSel(null)} onDone={refresh} />}
      {add && <AddBooking b={b} onClose={() => setAdd(false)} onDone={refresh} />}
      {block && <BlockTime b={b} onClose={() => setBlock(false)} onDone={refresh} />}
    </>
  )
}

function SlotPicker({
  b,
  service,
  resource,
  dateId,
  onPick,
  picked,
}: {
  b: Business
  service: string | null
  resource?: string | null
  dateId?: string
  onPick: (s: string) => void
  picked: string | null
}) {
  const [day, setDay] = useState(today(b))
  const q = useQuery({
    queryKey: ['slots', b.slug, service, resource, day],
    queryFn: () => resource ? owner.resourceSlots(b.slug, service!, resource, day) : fetchSlots(b.slug, service!, day),
    enabled: !!service,
  })
  return (
    <>
      <input
        id={dateId}
        aria-label="Дата"
        className="field"
        type="date"
        value={day}
        onChange={(e) => e.target.value && setDay(e.target.value)}
      />
      {!service ? (
        <p className="muted small">Выберите услугу.</p>
      ) : q.isPending ? (
        <p className="muted">Загрузка…</p>
      ) : q.isError ? (
        <p className="err">Не удалось получить время.</p>
      ) : q.data.length === 0 ? (
        <p className="muted">{resource ? 'У этого мастера нет свободного времени в этот день.' : 'В этот день приёма нет.'}</p>
      ) : (
        <div className="chips">
          {q.data.map((s) => (
            <button
              key={s.slot}
              disabled={!s.free}
              className={`chip ${picked === s.slot ? 'sel' : ''}`}
              onClick={() => onPick(s.slot)}
            >
              {fmtT(b, s.slot, 'HH:mm')}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

function Actions({
  b,
  bk,
  role = 'owner',
  onClose,
  onDone,
}: {
  b: Business
  bk: OwnerBooking
  role?: 'owner'|'manager'|'staff'
  onClose: () => void
  onDone: () => void
}) {
  const terms = businessTerms(b.business_type)
  const a = useAct(onDone, onClose)
  const [amount, setAmount] = useState('')
  const [move, setMove] = useState(false)
  const [slot, setSlot] = useState<string | null>(null)
  const [copyState, setCopyState] = useState<'idle' | 'done' | 'error'>('idle')
  const svc = useQuery({ queryKey: ['owner', 'svc', b.slug], queryFn: () => fetchServices(b.slug) })
  const sid = svc.data?.find((s) => s.id === bk.service_id)?.id ?? null
  const cents = formMoneyCents(amount) ?? 0
  const okAmt = cents > 0
  const phone = bk.customer_phone.replace(/\D/g, '')
  const copyDetails = async () => {
    const details = [
      `Клиент: ${bk.customer_name}`,
      `Телефон: ${bk.customer_phone}`,
      `Услуга: ${bk.service_name}`,
      `Дата и время: ${fmtT(b, bk.starts_at, 'd MMMM, HH:mm')}`,
      `${terms.resource}: ${bk.resource_name}`,
      bk.car ? `${terms.customerExtra}: ${bk.car}` : '',
      `Статус: ${STATUS[bk.status] ?? bk.status}`,
      `Стоимость: ${money(bk.price_cents / 100, b.currency)}`,
    ].filter(Boolean).join('\n')
    try {
      await navigator.clipboard.writeText(details)
      setCopyState('done')
      window.setTimeout(() => setCopyState('idle'), 1800)
    } catch {
      setCopyState('error')
      window.setTimeout(() => setCopyState('idle'), 2400)
    }
  }
  return (
    <Sheet
      title={bk.service_name}
      sub={`${fmtT(b, bk.starts_at, 'd MMMM, HH:mm')} · ${bk.resource_name}`}
      onClose={onClose}
    >
      <div className="booking-actions-content">
        <Err m={a.msg} />
        <section className="booking-client-card">
          <div className="booking-client-heading"><b>{bk.customer_name}</b><span className={`pill status-${bk.status}`}>{STATUS[bk.status] ?? bk.status}</span></div>
          {bk.customer_phone ? <a className="booking-client-phone" href={telHref(bk.customer_phone)}>{bk.customer_phone}</a> : <span className="muted small">Контакт клиента удалён</span>}
          {bk.car && bk.car !== 'Без пожеланий' && bk.car !== 'Удалено' && <span className="muted small">{terms.customerExtra}: {bk.car}</span>}
        </section>
        {!!bk.customer_phone && <div className="booking-contact-actions" aria-label="Связаться с клиентом">
          <a className="btn" href={telHref(bk.customer_phone)}>Позвонить</a>
          <a className="btn ghost" href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer">WhatsApp</a>
        </div>}
        <div className="booking-status-actions">
          {bk.status === 'booked' && <button className="btn" disabled={a.busy} onClick={() => a.run(() => role === 'staff' ? owner.staffSetStatus(bk.id, 'arrived') : owner.setStatus(bk.id, 'arrived'))}>{terms.arrivalAction}</button>}
          {(bk.status === 'booked' || bk.status === 'arrived') && <button className="btn" disabled={a.busy} onClick={() => a.run(() => role === 'staff' ? owner.staffSetStatus(bk.id, 'done') : owner.setStatus(bk.id, 'done'))}>{terms.finishAction}</button>}
        </div>
        <div className="booking-secondary-actions">
          {role !== 'staff' && bk.status === 'booked' && <button className="btn ghost" disabled={a.busy} onClick={() => setMove((value) => !value)}>{move ? 'Закрыть перенос' : 'Перенести запись'}</button>}
          <MoreMenu label="Дополнительные действия по записи">
            <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); void copyDetails() }}>{copyState === 'done' ? 'Детали скопированы' : copyState === 'error' ? 'Не удалось скопировать' : 'Копировать детали'}</button>
            {role !== 'staff' && bk.status === 'booked' && <button type="button" className="danger" disabled={a.busy} onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); if (window.confirm('Отменить эту запись?')) a.run(() => owner.cancel(bk.id)) }}>Отменить запись</button>}
            {role !== 'staff' && <button type="button" className="danger" disabled={a.busy} onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); if (window.confirm('Удалить имя, телефон и дополнительные данные клиента из этой записи? Действие необратимо.')) a.run(() => owner.erase(bk.id)) }}>Удалить данные клиента</button>}
          </MoreMenu>
        </div>
        {move && role !== 'staff' && bk.status === 'booked' && <section className="booking-reschedule-panel"><div><b>Новое время</b><span className="muted small">Выберите свободный слот для этой услуги.</span></div><SlotPicker b={b} service={sid} picked={slot} onPick={setSlot} /><button className="btn" disabled={!slot || a.busy} onClick={() => a.run(() => owner.reschedule(bk.id, slot!))}>Подтвердить перенос</button></section>}
        {role !== 'staff' && <details className="booking-payment-details"><summary><span><b>Оплата</b><small>{money(bk.paid_cents / 100, b.currency)} оплачено из {money(bk.price_cents / 100, b.currency)}</small></span><i aria-hidden="true">⌄</i></summary><div className="booking-payment-body"><label className="muted small" htmlFor={`booking-amount-${bk.id}`}>Сумма оплаты или возврата, {b.currency}</label><input id={`booking-amount-${bk.id}`} className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />{amount.trim()&&!okAmt&&<span className="err small" role="alert">Укажите сумму больше нуля, до двух знаков после запятой.</span>}{okAmt&&cents>bk.paid_cents&&<span className="err small" role="alert">Возврат не может превышать оплаченную сумму.</span>}<div className="booking-payment-actions"><button className="btn ghost mini" disabled={a.busy || !okAmt} onClick={() => a.run(() => owner.payment(bk.id, cents, 'payment'))}>Внести оплату</button><button className="btn ghost mini" disabled={a.busy || !okAmt || cents > bk.paid_cents} onClick={() => a.run(() => owner.payment(bk.id, cents, 'refund'))}>Вернуть</button></div></div></details>}
      </div>
    </Sheet>
  )
}

const Contact = (isAuto: boolean) => z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().refine(isFullPhone),
  car: isAuto ? z.string().trim().min(2).max(60) : z.string().trim().max(60),
})
function AddBooking({
  b,
  onClose,
  onDone,
}: {
  b: Business
  onClose: () => void
  onDone: () => void
}) {
  const a = useAct(onDone, onClose)
  const isAuto = isAutoBusiness(b.business_type)
  const field = isAuto
    ? { label: 'Автомобиль', placeholder: 'Марка и модель', empty: 'Не указан' }
    : { label: 'Пожелание (необязательно)', placeholder: 'Например: удобный мастер, комментарий', empty: 'Без пожеланий' }
  const svc = useQuery({ queryKey: ['owner', 'svc', b.slug], queryFn: () => fetchServices(b.slug) })
  const resources = useQuery({ queryKey: ['owner', 'resources', b.slug], queryFn: () => owner.resources(b.slug) })
  const prefsKey = `renvio-owner-booking-defaults:${b.slug}`
  const [savedPrefs] = useState(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(prefsKey) ?? '{}') as { service?: unknown; resource?: unknown }
      return { service: typeof parsed.service === 'string' ? parsed.service : '', resource: typeof parsed.resource === 'string' ? parsed.resource : '' }
    } catch { return { service: '', resource: '' } }
  })
  const [service, setService] = useState<string | null>(savedPrefs.service || null)
  const [resource, setResource] = useState<string | null>(savedPrefs.resource || null)
  const [slot, setSlot] = useState<string | null>(null)
  const [f, setF] = useState({ name: '', phone: '', car: '' })
  const [clientSearch, setClientSearch] = useState('')
  const [selectedCustomer, setSelectedCustomer] = useState<OwnerCustomerMatch | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const debouncedClientSearch = useDebouncedValue(clientSearch.trim(), 220)
  const customers = useQuery({
    queryKey: ['owner', 'customer-search', b.slug, debouncedClientSearch],
    queryFn: () => owner.searchCustomers(b.slug, debouncedClientSearch),
    enabled: debouncedClientSearch.length >= 2,
    staleTime: 30_000,
  })
  useEffect(() => {
    if (svc.data && service && !svc.data.some((item) => item.id === service)) setService(null)
  }, [svc.data, service])
  useEffect(() => {
    if (resources.data?.length && (!resource || !resources.data.some((item) => item.id === resource))) setResource(resources.data[0]!.id)
  }, [resources.data, resource])
  useEffect(() => {
    try { localStorage.setItem(prefsKey, JSON.stringify({ service, resource })) } catch { /* defaults are optional */ }
  }, [prefsKey, service, resource])
  const chooseCustomer = (customer: OwnerCustomerMatch) => {
    setF({ name: customer.customer_name, phone: customer.customer_phone, car: customer.car || '' })
    setSelectedCustomer(customer)
    setClientSearch('')
  }
  const v = Contact(isAuto).safeParse(f)
  const formIssues: OwnerFormIssue[] = []
  if (!service) formIssues.push({ field: 'Услуга', message: 'Выберите услугу.', targetId: 'new-booking-service' })
  if (!resource) formIssues.push({ field: 'Мастер', message: 'Выберите мастера.', targetId: 'booking-resource' })
  if (!slot) formIssues.push({ field: 'Время', message: 'Выберите свободный слот.', targetId: 'new-booking-date' })
  if (!f.name.trim()) formIssues.push({ field: 'Имя', message: 'Введите имя клиента.', targetId: 'new-booking-name' })
  if (!isFullPhone(f.phone)) formIssues.push({ field: 'Телефон', message: 'Введите полный номер телефона.', targetId: 'new-booking-phone' })
  if (isAuto && f.car.trim().length < 2) formIssues.push({ field: 'Автомобиль', message: 'Укажите марку и модель.', targetId: 'new-booking-car' })
  const createBooking = () => {
    setSubmitted(true)
    if (formIssues.length || !v.success) {
      const target = document.getElementById(formIssues[0]?.targetId ?? 'new-booking-name')
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      ;(target as HTMLElement | null)?.focus({ preventScroll: true })
      return
    }
    a.run(() => owner.create(b.slug, { service: service!, resource: resource!, start: slot!, name: f.name, phone: f.phone, car: isAuto ? f.car : f.car.trim() || field.empty }))
  }
  return (
    <Sheet title="Новая запись" onClose={onClose}>
      <Err m={a.msg} />
      {submitted && <FormErrorSummary issues={formIssues} />}
      <label className="muted small" htmlFor="new-booking-service">
        Услуга
      </label>
      <select
        id="new-booking-service"
        className="field"
        value={service ?? ''}
        onChange={(e) => {
          setService(e.target.value || null)
          setSlot(null)
        }}
      >
        <option value="">Выберите…</option>
        {svc.data?.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <label className="muted small" htmlFor="booking-resource">Мастер</label>
      <select id="booking-resource" className="field" value={resource ?? ''} onChange={(e) => { setResource(e.target.value || null); setSlot(null) }} disabled={!resources.data?.length}>
        <option value="">{resources.isPending ? 'Загружаем мастеров…' : 'Выберите мастера…'}</option>
        {resources.data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <SlotPicker b={b} service={service} resource={resource} dateId="new-booking-date" picked={slot} onPick={setSlot} />
      <label className="muted small" htmlFor="booking-customer-search">Найти постоянного клиента</label>
      <input
        id="booking-customer-search"
        className="field"
        value={selectedCustomer ? `${selectedCustomer.customer_name} · ${selectedCustomer.customer_phone}` : clientSearch}
        onChange={(e) => { setSelectedCustomer(null); setClientSearch(e.target.value) }}
        placeholder="Имя или телефон"
        autoComplete="off"
      />
      {!selectedCustomer && debouncedClientSearch.length >= 2 && <div className="booking-customer-results" role="listbox" aria-label="Найденные клиенты">
        {customers.isPending ? <span className="muted small">Ищем клиента…</span> : customers.isError ? <span className="err small">Не удалось выполнить поиск.</span> : customers.data?.length ? customers.data.map((customer) => (
          <button type="button" role="option" aria-selected="false" key={`${customer.customer_phone}-${customer.last_seen}`} onClick={() => chooseCustomer(customer)}>
            <b>{customer.customer_name}</b><span>{customer.customer_phone}{customer.car ? ` · ${customer.car}` : ''}</span>
          </button>
        )) : <span className="muted small">Совпадений нет — заполните данные вручную.</span>}
      </div>}
      {(['name', 'phone', 'car'] as const).map((k) => (
        <input
          key={k}
          id={`new-booking-${k}`}
          className="field"
          placeholder={{ name: 'Имя', phone: PHONE_PLACEHOLDER, car: field.placeholder }[k]}
          aria-label={{ name: 'Имя', phone: 'Телефон', car: field.label }[k]}
          type={k === 'phone' ? 'tel' : 'text'}
          inputMode={k === 'phone' ? 'tel' : undefined}
          maxLength={k === 'phone' ? 18 : k === 'car' ? 60 : 80}
          value={f[k]}
          onChange={(e) => setF({ ...f, [k]: k === 'phone' ? maskPhone(e.target.value, f.phone) : e.target.value })}
        />
      ))}
      <button
        className="btn"
        disabled={a.busy}
        onClick={createBooking}
      >
        {a.busy ? 'Создаём запись…' : 'Создать запись'}
      </button>
    </Sheet>
  )
}

function BlockTime({
  b,
  onClose,
  onDone,
}: {
  b: Business
  onClose: () => void
  onDone: () => void
}) {
  const terms = businessTerms(b.business_type)
  const a = useAct(onDone, onClose)
  const res = useQuery({
    queryKey: ['owner', 'res', b.slug],
    queryFn: () => owner.resources(b.slug),
  })
  const [r, setR] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const ok = r && from && to && fromZonedTime(to, b.timezone) > fromZonedTime(from, b.timezone)
  return (
    <Sheet
      title={`Блокировка ${terms.resource === 'пост' ? 'рабочего поста' : terms.resource}`}
      sub="Время указывается по часовому поясу студии"
      onClose={onClose}
    >
      <Err m={a.msg} />
      <select aria-label={resourceTerm(b.business_type)} className="field" value={r} onChange={(e) => setR(e.target.value)}>
        <option value="">Выберите {terms.resource}…</option>
        {res.data?.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
      <label className="muted small" htmlFor="bf">
        С
      </label>
      <input
        id="bf"
        className="field"
        type="datetime-local"
        value={from}
        onChange={(e) => setFrom(e.target.value)}
      />
      <label className="muted small" htmlFor="bt">
        До
      </label>
      <input
        id="bt"
        className="field"
        type="datetime-local"
        value={to}
        onChange={(e) => setTo(e.target.value)}
      />
      <button
        className="btn"
        disabled={!ok || a.busy}
        onClick={() =>
          a.run(() =>
            owner.block(
              b.slug,
              r,
              fromZonedTime(from, b.timezone).toISOString(),
              fromZonedTime(to, b.timezone).toISOString(),
            ),
          )
        }
      >
        Заблокировать
      </button>
    </Sheet>
  )
}
