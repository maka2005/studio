import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchServices, owner, type OwnerPromo, type PromoRules } from '../../lib/api'
import { formInteger, formMoneyCents } from '../../lib/formValues'
import { isFullPhone, maskPhone, PHONE_PLACEHOLDER } from '../../lib/phone'
import { money } from '../../lib/format'
import type { Business } from '../../lib/tenant'
import { MoreMenu } from './shared'
import { useOwnerSaveAction } from './save-dock.context'

const days = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const scopes = { all: 'Все услуги', services: 'Конкретные услуги', category: 'Категории', combo: 'Комбинация услуг' }
const audiences = { all: 'Все клиенты', first: 'Первый визит', loyal: 'Постоянные клиенты', personal: 'Персональный по телефону' }
const emptyRules: PromoRules = {
  scope: 'all', service_ids: [], categories: [], audience: 'all', min_visits: 5, phone: '',
  min_order_cents: 0, weekdays: [], time_from: '', time_to: '', date_from: '', date_to: '', per_customer_limit: null,
}
const emptyDraft = () => ({
  code: '', kind: 'percent' as 'percent' | 'fixed', value: '10', limit: '',
  rules: { ...emptyRules }, minOrder: '', visits: '5', perCustomer: '',
})
type Draft = ReturnType<typeof emptyDraft>

export function Promos({ b }: { b: Business }) {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['owner', 'promos', b.slug], queryFn: () => owner.promos(b.slug) })
  const services = useQuery({ queryKey: ['owner', 'services', b.slug], queryFn: () => fetchServices(b.slug, true) })
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [editing, setEditing] = useState<OwnerPromo | null>(null)
  const [saved, setSaved] = useState(() => JSON.stringify([null, emptyDraft()]))
  const [message, setMessage] = useState('')
  const formRef = useRef<HTMLDivElement>(null)
  const update = (patch: Partial<Draft>) => setDraft(v => ({ ...v, ...patch }))
  const rule = <K extends keyof PromoRules,>(key: K, value: PromoRules[K]) =>
    setDraft(v => ({ ...v, rules: { ...v.rules, [key]: value } }))
  const toggleItem = <T,>(items: T[], item: T) => items.includes(item) ? items.filter(x => x !== item) : [...items, item]
  const r = draft.rules
  const discount = draft.kind === 'percent' ? formInteger(draft.value, 1, 100) : formMoneyCents(draft.value)
  const minOrder = draft.minOrder.trim() ? formMoneyCents(draft.minOrder) : 0
  const visits = formInteger(draft.visits, 1, 999999)
  const perCustomer = draft.perCustomer.trim() ? formInteger(draft.perCustomer, 1, 999999) : null
  const issues = [
    !/^[A-Z0-9_-]{3,24}$/.test(draft.code.trim()) && 'Код должен содержать 3–24 латинские буквы, цифры, _ или -.',
    (discount === null || discount <= 0) && 'Укажите положительную скидку. Процент должен быть от 1 до 100.',
    !!draft.limit.trim() && formInteger(draft.limit, 1, 2147483647) === null && 'Общий лимит должен быть целым числом от 1.',
    minOrder === null && 'Проверьте минимальную сумму заказа.',
    !!draft.perCustomer.trim() && perCustomer === null && 'Лимит на клиента должен быть целым числом от 1.',
    (r.scope === 'services' && !r.service_ids.length) && 'Выберите хотя бы одну услугу.',
    (r.scope === 'combo' && (r.service_ids.length < 2 || r.service_ids.length > 3)) && 'Для комбинации выберите 2–3 услуги.',
    (r.scope === 'category' && !r.categories.length) && 'Выберите хотя бы одну категорию.',
    (r.audience === 'loyal' && visits === null) && 'Укажите число завершённых визитов от 1 до 999999.',
    (r.audience === 'personal' && !isFullPhone(r.phone)) && 'Укажите полный телефон клиента.',
    (!!r.date_from && !!r.date_to && r.date_to < r.date_from) && 'Конечная дата должна быть не раньше начальной.',
    ((!!r.time_from || !!r.time_to) && (!r.time_from || !r.time_to || r.time_from >= r.time_to)) && 'Укажите начало и конец времени. Конец должен быть позже начала.',
  ].filter((x): x is string => !!x)
  const dirty = JSON.stringify([editing?.id ?? null, draft]) !== saved
  const refresh = () => void qc.invalidateQueries({ queryKey: ['owner', 'promos', b.slug] })
  const reset = () => {
    const next = emptyDraft()
    setDraft(next); setEditing(null); setSaved(JSON.stringify([null, next]))
  }
  const save = useMutation({
    mutationFn: async () => {
      if (issues.length || discount === null || minOrder === null) throw new Error('Проверьте условия промокода.')
      const rules: PromoRules = {
        ...r, service_ids: r.scope === 'services' || r.scope === 'combo' ? r.service_ids : [],
        categories: r.scope === 'category' ? r.categories : [], phone: r.audience === 'personal' ? r.phone : '',
        min_visits: visits ?? 5, min_order_cents: minOrder, per_customer_limit: perCustomer,
      }
      return owner.upsertPromo(b.slug, { id: editing?.id, code: draft.code.trim(), kind: draft.kind,
        value: discount, limit: draft.limit.trim() ? Number(draft.limit) : null, active: editing?.active ?? true, rules })
    },
    onSuccess: () => { reset(); setMessage('Промокод сохранён.'); refresh() },
    onError: () => setMessage('Не удалось сохранить промокод. Проверьте условия и повторите.'),
  })
  const toggle = useMutation({
    mutationFn: (p: OwnerPromo) => owner.upsertPromo(b.slug, { id: p.id, code: p.code, kind: p.discount_kind,
      value: p.discount_value, limit: p.usage_limit, active: !p.active, rules: p.rules }),
    onSuccess: refresh, onError: () => setMessage('Не удалось изменить статус промокода.'),
  })
  const remove = useMutation({
    mutationFn: (id: string) => owner.deletePromo(b.slug, id),
    onSuccess: () => { if (editing) reset(); refresh() },
    onError: () => setMessage('Не удалось удалить промокод.'),
  })
  const edit = (p: OwnerPromo) => {
    const rules = { ...emptyRules, ...p.rules }
    const next: Draft = { code: p.code, kind: p.discount_kind, value: String(p.discount_kind === 'fixed' ? p.discount_value / 100 : p.discount_value),
      limit: p.usage_limit == null ? '' : String(p.usage_limit), rules,
      minOrder: rules.min_order_cents ? String(rules.min_order_cents / 100) : '',
      visits: String(rules.min_visits || 5), perCustomer: rules.per_customer_limit == null ? '' : String(rules.per_customer_limit) }
    setEditing(p); setDraft(next); setSaved(JSON.stringify([p.id, next])); setMessage('')
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  useOwnerSaveAction('promo:' + b.slug, editing ? 'Промокод' : 'Новый промокод', dirty, save.isPending,
    () => save.mutateAsync(), JSON.stringify(draft), raw => {
      try { setDraft(JSON.parse(raw) as Draft) } catch { /* ignore malformed draft */ }
    }, !issues.length)
  const categories = [...new Set((services.data ?? []).map(s => s.category))].filter(Boolean)
  return <div className="col">
    <div className="admin-subheading"><div><h2>Промокоды</h2><p className="muted small">Настройте скидку и условия для визита.</p></div></div>
    <div ref={formRef} className="card col">
      <h3>{editing ? 'Изменить промокод' : 'Добавить промокод'}</h3>
      <label className="muted small">Код<input className="field" maxLength={24} placeholder="Например POLISH15" value={draft.code} onChange={e => update({ code: e.target.value.toUpperCase() })} /></label>
      <div className="row wrap">
        <label className="col muted small">Тип скидки<select className="field" value={draft.kind} onChange={e => update({ kind: e.target.value as Draft['kind'] })}><option value="percent">Процент</option><option value="fixed">Сумма, {b.currency}</option></select></label>
        <label className="col muted small">Размер<input className="field" inputMode="decimal" value={draft.value} onChange={e => update({ value: e.target.value })} /></label>
        <label className="col muted small">Общий лимит<input className="field" inputMode="numeric" placeholder="Без лимита" value={draft.limit} onChange={e => update({ limit: e.target.value })} /></label>
      </div>
      <label className="muted small">На что действует
        <select className="field" value={r.scope} onChange={e => rule('scope', e.target.value as PromoRules['scope'])}>
          {Object.entries(scopes).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </label>
      {(r.scope === 'services' || r.scope === 'combo') && <div className="col">
        <span className="muted small">{r.scope === 'combo' ? 'Выберите 2–3 услуги, которые нужны вместе. Скидка действует на весь визит.' : 'Выберите услуги, на которые распространяется скидка.'}</span>
        {services.isPending ? <span>Загрузка услуг…</span> : services.isError ? <button className="link" onClick={() => void services.refetch()}>Повторить загрузку услуг</button> :
          (services.data ?? []).filter(s => s.active || r.service_ids.includes(s.id)).map(s => <label className="check" key={s.id}>
            <input type="checkbox" checked={r.service_ids.includes(s.id)} onChange={() => rule('service_ids', toggleItem(r.service_ids, s.id))} />{s.name}
          </label>)}
      </div>}
      {r.scope === 'category' && <div className="col">{categories.map(c => <label key={c} className="check">
        <input type="checkbox" checked={r.categories.includes(c)} onChange={() => rule('categories', toggleItem(r.categories, c))} />{c}
      </label>)}</div>}
      <label className="muted small">Для кого
        <select className="field" value={r.audience} onChange={e => rule('audience', e.target.value as PromoRules['audience'])}>
          {Object.entries(audiences).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </label>
      {r.audience === 'first' && <p className="muted small">По телефону не должно быть завершённых визитов или другой активной записи в этой студии.</p>}
      {r.audience === 'loyal' && <label className="muted small">Минимум завершённых визитов<input className="field" inputMode="numeric" value={draft.visits} onChange={e => update({ visits: e.target.value })} /></label>}
      {r.audience === 'personal' && <label className="muted small">Телефон клиента
        <input className="field" type="tel" placeholder={PHONE_PLACEHOLDER} value={r.phone} onChange={e => rule('phone', maskPhone(e.target.value, r.phone))} />
        <span className="muted small">Можно указать телефон нового клиента до его первого визита.</span>
      </label>}
      <details>
        <summary>Дополнительные условия</summary>
        <div className="col">
          <label className="muted small">Минимальная сумма визита, {b.currency}<input className="field" inputMode="decimal" placeholder="Без ограничения" value={draft.minOrder} onChange={e => update({ minOrder: e.target.value })} /></label>
          <label className="muted small">Использований на клиента<input className="field" inputMode="numeric" placeholder="Без лимита" value={draft.perCustomer} onChange={e => update({ perCustomer: e.target.value })} /></label>
          <span className="muted small">Дни недели. Если ничего не выбрано, код действует каждый день.</span>
          <div className="row wrap">{days.map((day, i) => <label key={day} className="check">
            <input type="checkbox" checked={r.weekdays.includes(i + 1)} onChange={() => rule('weekdays', toggleItem(r.weekdays, i + 1))} />{day}
          </label>)}</div>
          <div className="row wrap">
            <label className="col muted small">Дата с<input className="field" type="date" value={r.date_from} onChange={e => rule('date_from', e.target.value)} /></label>
            <label className="col muted small">Дата по<input className="field" type="date" value={r.date_to} onChange={e => rule('date_to', e.target.value)} /></label>
          </div>
          <div className="row wrap">
            <label className="col muted small">Время с<input className="field" type="time" value={r.time_from} onChange={e => rule('time_from', e.target.value)} /></label>
            <label className="col muted small">Время до<input className="field" type="time" value={r.time_to} onChange={e => rule('time_to', e.target.value)} /></label>
          </div>
          <p className="muted small">Даты и время проверяются по началу визита в часовом поясе студии.</p>
        </div>
      </details>
      {dirty && issues.length > 0 && <ul className="err small" role="alert">{issues.map(x => <li key={x}>{x}</li>)}</ul>}
      {message && <p className="muted small" role="status">{message}</p>}
      <div className="row wrap"><button className="btn" disabled={save.isPending || !!issues.length || !dirty} onClick={() => save.mutate()}>{save.isPending ? 'Сохраняем…' : editing ? 'Сохранить' : 'Создать промокод'}</button>
        {editing && <button className="btn ghost" onClick={() => { reset(); setMessage('') }}>Отмена</button>}</div>
    </div>
    {list.isPending ? <p className="muted">Загрузка промокодов…</p> : list.isError ? <p className="err">Не удалось загрузить промокоды. <button className="link" onClick={() => void list.refetch()}>Повторить</button></p> :
      list.data?.map(p => <div className="card row between admin-promo-row" key={p.id}>
        <div><b>{p.code}</b><p className="muted small">{p.discount_kind === 'percent' ? p.discount_value + '%' : money(p.discount_value / 100, b.currency)} · {scopes[p.rules?.scope ?? 'all']} · {audiences[p.rules?.audience ?? 'all']}</p>
          <p className="muted small">Использован {p.used_count}{p.usage_limit ? ' из ' + p.usage_limit : ' · без лимита'} · {p.active ? 'Активен' : 'Отключён'}</p></div>
        <MoreMenu label={'Действия для промокода ' + p.code}><button onClick={() => edit(p)}>Изменить</button>
          <button disabled={toggle.isPending} onClick={() => toggle.mutate(p)}>{p.active ? 'Отключить' : 'Включить'}</button>
          <button className="danger" disabled={remove.isPending} onClick={() => { if (window.confirm('Удалить промокод ' + p.code + '?')) remove.mutate(p.id) }}>Удалить</button>
        </MoreMenu>
      </div>)}
  </div>
}
