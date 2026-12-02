import type { ReactNode } from 'react';
import './FeaturePreview.scss';

type PreviewProps = { featureId: string; label: string };

const navItems = [
  ['Календарь', 'calendar'],
  ['Записи', 'bookings'],
  ['Услуги', 'services'],
  ['Команда', 'staff'],
  ['Отчёты', 'analytics'],
] as const;

const appointments = [
  { time: '09:30', client: 'Клиент 01', service: 'Диагностика', status: 'Подтверждена', tone: 'teal' },
  { time: '11:00', client: 'Клиент 02', service: 'Замена масла', status: 'Новая', tone: 'orange' },
  { time: '13:30', client: 'Клиент 03', service: 'Полировка', status: 'Подтверждена', tone: 'blue' },
];

function PreviewShell({ featureId, children }: { featureId: string; children: ReactNode }) {
  const selected = featureId === 'prices' ? 'services' : featureId === 'access' ? 'staff' : featureId;
  return (
    <div className="feature-preview__shell">
      <aside className="feature-preview__sidebar" aria-hidden="true">
        <div className="feature-preview__brand"><span>R</span> RENVIO</div>
        <div className="feature-preview__workspace"><i /> Graphite <b>⌄</b></div>
        <nav>
          {navItems.map(([name, id]) => <div className={selected === id ? 'is-active' : ''} key={id}><i />{name}</div>)}
        </nav>
        <div className="feature-preview__sidebar-bottom"><i /> Настройки</div>
      </aside>
    <main className={`feature-preview__main feature-preview__main--${featureId}`}>{children}</main>
    </div>
  );
}

function PageHeading({ eyebrow, title, action }: { eyebrow: string; title: string; action?: string }) {
  return <div className="feature-preview__heading"><div><small>{eyebrow}</small><h3>{title}</h3></div>{action && <button type="button" tabIndex={-1}>{action}</button>}</div>;
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="feature-preview__metric"><span>{label}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</div>;
}

function BookingPreview() {
  return (
    <div className="feature-preview__booking">
      <div className="feature-preview__booking-brand"><span>R</span><div><b>GRAPHITE</b><small>Автосервис · Алматы</small></div><i>✓</i></div>
      <div className="feature-preview__booking-copy"><small>ЗАПИСЬ ОНЛАЙН</small><h3>Выберите услугу</h3><p>Свободное время — без звонка</p></div>
      <div className="feature-preview__service-options">
        <div className="is-selected"><span><b>Диагностика автомобиля</b><small>60 минут · от 8 000 ₸</small></span><i>›</i></div>
        <div><span><b>Замена масла</b><small>45 минут · от 5 000 ₸</small></span><i>›</i></div>
        <div><span><b>Детейлинг</b><small>2 часа · от 25 000 ₸</small></span><i>›</i></div>
      </div>
      <div className="feature-preview__booking-footer"><span>Шаг 1 из 3</span><button type="button" tabIndex={-1}>Продолжить <b>→</b></button></div>
    </div>
  );
}

function CalendarPreview() {
  const columns = [
    { name: 'Арман', events: [{ top: 12, height: 29, title: 'Диагностика', time: '09:30' }, { top: 52, height: 27, title: 'Замена масла', time: '13:00' }] },
    { name: 'Данияр', events: [{ top: 28, height: 31, title: 'Полировка', time: '11:00' }] },
    { name: 'Руслан', events: [{ top: 10, height: 26, title: 'ТО автомобиля', time: '09:00' }, { top: 62, height: 25, title: 'Диагностика', time: '15:00' }] },
  ];
  return <PreviewShell featureId="calendar"><PageHeading eyebrow="СРЕДА, 3 ДЕКАБРЯ" title="Расписание" action="+ Запись" /><div className="feature-preview__calendar-toolbar"><button type="button" tabIndex={-1}>‹</button><b>3 декабря 2026</b><button type="button" tabIndex={-1}>›</button><span>День&nbsp;&nbsp; Неделя</span></div><div className="feature-preview__calendar"><div className="feature-preview__time"><span>09:00</span><span>11:00</span><span>13:00</span><span>15:00</span></div>{columns.map((column) => <div className="feature-preview__calendar-col" key={column.name}><b>{column.name}</b><div className="feature-preview__calendar-track">{column.events.map((event) => <div className={`feature-preview__event ${event.title === 'Полировка' ? 'is-orange' : ''}`} key={`${column.name}-${event.time}`} style={{ top: `${event.top}%`, height: `${event.height}%` }}><b>{event.title}</b><small>{event.time}</small></div>)}</div></div>)}</div></PreviewShell>;
}

function ServicesPreview({ prices = false }: { prices?: boolean }) {
  const items = [
    ['Диагностика автомобиля', '60 мин', '8 000 ₸'],
    ['Замена моторного масла', '45 мин', '5 000 ₸'],
    ['Полировка кузова', '3 часа', '32 000 ₸'],
    ['Комплексная мойка', '90 мин', '12 000 ₸'],
  ];
  return <PreviewShell featureId={prices ? 'prices' : 'services'}><PageHeading eyebrow="КАТАЛОГ" title={prices ? 'Цены и услуги' : 'Услуги'} action={prices ? 'Обновить цены' : '+ Добавить услугу'} /><div className="feature-preview__tabs"><b>{prices ? 'Все цены' : 'Все услуги'} <i>12</i></b><span>Диагностика</span><span>Обслуживание</span><span>Детейлинг</span></div><div className="feature-preview__table"><div className="feature-preview__table-head"><span>Название</span><span>Длительность</span><span>{prices ? 'Цена' : 'Стоимость'}</span></div>{items.map((item, index) => <div className="feature-preview__table-row" key={item[0]}><i className={`feature-preview__service-icon service-${index + 1}`}>{['Д', 'З', 'П', 'М'][index]}</i><b>{item[0]}<small>{index < 2 ? 'Обслуживание' : 'Уход за авто'}</small></b><span>{item[1]}</span><strong>{item[2]}</strong></div>)}</div><div className="feature-preview__table-foot"><span>Показано 4 из 12 услуг</span><span>Настроено сегодня <b>·</b></span></div></PreviewShell>;
}

function StaffPreview() {
  const team = [['А', 'Арман С.', 'Мастер-приёмщик', 'На смене', '09:00–18:00'], ['Д', 'Данияр К.', 'Автомеханик', 'На смене', '09:00–18:00'], ['Р', 'Руслан Б.', 'Детейлер', 'Перерыв', '10:00–19:00']];
  return <PreviewShell featureId="staff"><PageHeading eyebrow="КОМАНДА" title="Сотрудники" action="+ Сотрудник" /><div className="feature-preview__staff-summary"><Metric label="В команде" value="8" hint="сотрудников"/><Metric label="Сегодня на смене" value="5" hint="из 8 сотрудников"/><Metric label="Загрузка" value="72%" hint="на этой неделе"/></div><div className="feature-preview__staff-list">{team.map((person, index) => <div className="feature-preview__staff-row" key={person[0]}><i className={`feature-preview__avatar avatar-${index}`}>{person[0]}</i><b>{person[1]}<small>{person[2]}</small></b><span className={index === 2 ? 'is-break' : ''}><i />{person[3]}</span><small>{person[4]}</small></div>)}</div><div className="feature-preview__staff-note">График работы · 3 декабря <b>Посмотреть расписание →</b></div></PreviewShell>;
}

function AccessPreview() {
  const rows: [string, boolean, boolean, boolean][] = [['Записи', true, true, true], ['Клиенты', true, true, false], ['Отчёты', true, false, false], ['Настройки', true, false, false]];
  return <PreviewShell featureId="access"><PageHeading eyebrow="КОМАНДА · ДОСТУП" title="Права сотрудников" action="Настроить роли" /><div className="feature-preview__access-intro"><span>Кому что доступно</span><b>Управляйте доступом по ролям</b></div><div className="feature-preview__access-grid"><div className="access-head">РАЗДЕЛ</div><div className="access-head">ВЛАДЕЛЕЦ</div><div className="access-head">АДМИНИСТРАТОР</div><div className="access-head">МАСТЕР</div>{rows.map((row) => <div className="feature-preview__access-row" key={row[0]}><b>{row[0]}</b>{row.slice(1).map((allowed, index) => <span className={allowed ? 'allowed' : ''} key={index}>{allowed ? '✓' : '—'}</span>)}</div>)}</div><div className="feature-preview__access-tip"><i>i</i> Мастер видит только своё расписание и записи</div></PreviewShell>;
}

function BookingQueuePreview() {
  return <PreviewShell featureId="bookings"><PageHeading eyebrow="СЕГОДНЯ · 3 ДЕКАБРЯ" title="Записи" action="+ Запись" /><div className="feature-preview__booking-stats"><Metric label="Всего записей" value="12"/><Metric label="Ожидают ответа" value="3"/><Metric label="Завершено" value="6"/></div><div className="feature-preview__queue-filter"><span>Все записи <b>12</b></span><span>Ожидают <b>3</b></span><small>Поиск по клиенту</small></div><div className="feature-preview__queue">{appointments.map((appointment) => <div className="feature-preview__queue-row" key={appointment.time}><b>{appointment.time}<small>3 дек.</small></b><span>{appointment.client}<small>{appointment.service}</small></span><i className={`status-${appointment.tone}`}>{appointment.status}</i><b>···</b></div>)}</div></PreviewShell>;
}

function AnalyticsPreview({ popular = false }: { popular?: boolean }) {
  const bars = popular ? [38, 64, 48, 88, 58, 72, 100] : [34, 55, 44, 68, 54, 80, 63, 94, 70, 88, 58, 100];
  const popularServices = [
    { name: 'Диагностика', count: '48', width: 86 },
    { name: 'Замена масла', count: '36', width: 68 },
    { name: 'Полировка кузова', count: '24', width: 48 },
    { name: 'Комплексная мойка', count: '18', width: 34 },
  ];
  return <PreviewShell featureId="analytics"><PageHeading eyebrow="ОТЧЁТЫ · ДЕКАБРЬ" title={popular ? 'Популярные услуги' : 'Показатели сервиса'} action="3–9 декабря⌄" />{popular ? <div className="feature-preview__popular"><div className="feature-preview__popular-top"><span>Услуга</span><span>Записи</span></div>{popularServices.map(({ name, count, width }) => <div className="feature-preview__popular-row" key={name}><b>{name}<small>Обслуживание</small></b><div><i style={{ width: `${width}%` }} /></div><strong>{count}</strong></div>)}</div> : <><div className="feature-preview__analytics-metrics"><Metric label="Записи" value="86" hint="↑ 12%"/><Metric label="Выручка" value="1,24 млн ₸" hint="↑ 8%"/><Metric label="Завершено" value="71" hint="из 86"/></div><div className="feature-preview__chart"><div className="feature-preview__chart-title"><b>Записи по дням</b><span>Эта неделя</span></div><div className="feature-preview__bars">{bars.map((height, index) => <div key={index}><i className={index === 9 ? 'is-current' : ''} style={{ height: `${height}%` }} /><small>{['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт'][index]}</small></div>)}</div></div></>}</PreviewShell>;
}

function PromoPreview() {
  const promos = [['WELCOME10', 'Скидка 10%', '148 применений', 'Активен'], ['OIL2026', '−2 000 ₸ на замену масла', '56 применений', 'Активен']];
  return <PreviewShell featureId="promo"><PageHeading eyebrow="ПРИВЛЕЧЕНИЕ КЛИЕНТОВ" title="Промокоды" action="+ Создать промокод" /><div className="feature-preview__promo-summary"><Metric label="Активных промокодов" value="2"/><Metric label="Использовали клиенты" value="204"/><Metric label="Экономия клиентов" value="186 000 ₸"/></div><div className="feature-preview__promo-list">{promos.map((promo, index) => <div className="feature-preview__promo-row" key={promo[0]}><i className={`feature-preview__ticket ticket-${index}`}><b>%</b></i><span><b>{promo[0]}</b><small>{promo[1]}</small></span><small>{promo[2]}</small><i className={index === 2 ? 'is-expired' : 'is-live'}>{promo[3]}</i></div>)}</div><div className="feature-preview__promo-foot">Промокоды применяются к стоимости услуги автоматически</div></PreviewShell>;
}

export function FeaturePreview({ featureId, label }: PreviewProps) {
  if (featureId === 'online-booking') return <div className="feature-preview" role="img" aria-label={label}><BookingPreview /></div>;

  let view: ReactNode;
  switch (featureId) {
    case 'calendar': view = <CalendarPreview />; break;
    case 'services': view = <ServicesPreview />; break;
    case 'prices': view = <ServicesPreview prices />; break;
    case 'staff': view = <StaffPreview />; break;
    case 'access': view = <AccessPreview />; break;
    case 'bookings': view = <BookingQueuePreview />; break;
    case 'analytics': view = <AnalyticsPreview />; break;
    case 'popular': view = <AnalyticsPreview popular />; break;
    case 'promo': view = <PromoPreview />; break;
    default: view = <BookingQueuePreview />;
  }
  return <div className="feature-preview" role="img" aria-label={label}>{view}</div>;
}
