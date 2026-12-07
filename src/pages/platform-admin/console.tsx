import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Logo } from '../../components/BrandMark';
import { PLATFORM_ROLE_LABEL, TABS, call, useLoad, type LeadPrefill, type Row, type Tab } from './shared.logic';

const Dashboard = lazy(() => import('./dashboard').then((m) => ({ default: m.Dashboard })));
const BillingDocuments = lazy(() => import('./billing').then((m) => ({ default: m.BillingDocuments })));
const Payments = lazy(() => import('./billing').then((m) => ({ default: m.Payments })));
const Plans = lazy(() => import('./billing').then((m) => ({ default: m.Plans })));
const Subscriptions = lazy(() => import('./billing').then((m) => ({ default: m.Subscriptions })));
const Admins = lazy(() => import('./operations').then((m) => ({ default: m.Admins })));
const PlatformLegal = lazy(() => import('./legal').then((m) => ({ default: m.PlatformLegal })));
const Audit = lazy(() => import('./operations').then((m) => ({ default: m.Audit })));
const BusinessLeads = lazy(() => import('./operations').then((m) => ({ default: m.BusinessLeads })));
const PlatformNotifications = lazy(() => import('./operations').then((m) => ({ default: m.PlatformNotifications })));
const PlatformServiceAdmin = lazy(() => import('./operations').then((m) => ({ default: m.PlatformServiceAdmin })));
const Settings = lazy(() => import('./operations').then((m) => ({ default: m.Settings })));
const SupportQueue = lazy(() => import('./operations').then((m) => ({ default: m.SupportQueue })));
const CreateTenant = lazy(() => import('./tenants').then((m) => ({ default: m.CreateTenant })));
const TenantCard = lazy(() => import('./tenants').then((m) => ({ default: m.TenantCard })));
const Tenants = lazy(() => import('./tenants').then((m) => ({ default: m.Tenants })));

export function Console({ onLogout, role, accountEmail }: { onLogout: () => void; onMfa: () => void; role: string; accountEmail: string }) {
  const [tab, setTab] = useState<Tab>(role === 'support' ? 'Поддержка' : 'Главная');
  const [openTenant, setOpenTenant] = useState<string | null>(null);
  const [leadPrefill, setLeadPrefill] = useState<LeadPrefill | null>(null);
  const platformNotices=useLoad<Row[]>('notifications',{limit:200})
  const { reload: reloadPlatformNotices } = platformNotices
  // A new response is surfaced even when the administrator stays on another section.
  useEffect(()=>{const timer=window.setInterval(()=>void reloadPlatformNotices(),30_000);return()=>window.clearInterval(timer)},[reloadPlatformNotices])
  const visibleTabs = useMemo(() => TABS.filter((t) => {
    if (role === 'owner') return true;
    if (t === 'Реквизиты') return false;
    if (t === 'Поддержка') return role === 'support';
    if (t === 'Заявки с сайта') return role === 'support' || role === 'owner';
    if(t==='Объявления и статус')return false;
    if (t === 'Администраторы') return false;
    if (t === 'Новая организация' || t === 'Настройки') return false;
    if (role === 'finance') return !['Организации','Уведомления','Администраторы','Настройки'].includes(t);
    if (role === 'read_only') return !['Уведомления','Документы'].includes(t);
    return !['Главная','Подписки','Тарифы','Платежи','Настройки'].includes(t);
  }), [role]);
  useEffect(() => { if (!visibleTabs.includes(tab)) setTab(role === 'support' ? 'Поддержка' : 'Главная'); }, [role, tab, visibleTabs]);
  return (
    <main className="page pf-wide">
      <header className="pf-app-header"><div className="pf-brand"><div><b className="pf-wordmark"><Logo height={12} /></b><span>Platform console</span></div></div><div className="pf-header-actions"><span className="pf-header-user">{PLATFORM_ROLE_LABEL[role] ?? 'Нет доступа'}{accountEmail && <><br/><small>{accountEmail}</small></>}</span><button className="pf-logout" onClick={onLogout}>Выйти</button></div></header>
      <div className="pf-console-layout"><nav className="pf-tabs" aria-label="Разделы платформы">{visibleTabs.map((t) => <button key={t} className={tab === t && !openTenant ? 'is-current' : ''} onClick={() => { setOpenTenant(null); setTab(t); if(t==='Уведомления'){const ids=platformNotices.data?.filter(x=>!x.is_read).map(x=>String(x.id))??[];if(ids.length)void call('notifications_read',{ids}).then(()=>platformNotices.reload())} }}>{t}{t==='Уведомления'&&platformNotices.data?.some(x=>!x.is_read)&&<i className="admin-unread-dot" aria-label="Есть непрочитанные уведомления"/>}</button>)}</nav>
      <section className="pf-console-content"><Suspense fallback={<p className="muted">Загрузка раздела…</p>}>{openTenant ? <TenantCard id={openTenant} role={role} onBack={() => setOpenTenant(null)} />
        : tab === 'Главная' ? <Dashboard onOpen={setOpenTenant} onNavigate={setTab} />
        : tab === 'Организации' ? <Tenants onOpen={setOpenTenant} />
        : tab === 'Поддержка' ? <SupportQueue />
        : tab === 'Заявки с сайта' ? <BusinessLeads canConnect={role === 'owner'} onConnect={(lead) => { setLeadPrefill(lead); setTab('Новая организация'); }} />
        : tab === 'Новая организация' ? <CreateTenant key={leadPrefill?.id ?? 'new'} prefill={leadPrefill} onCreated={(id) => { setLeadPrefill(null); setOpenTenant(id); }} />
        : tab === 'Подписки' ? <Subscriptions onOpen={setOpenTenant} />
        : tab === 'Тарифы' ? <Plans />
        : tab === 'Платежи' ? <Payments />
        : tab === 'Документы' ? <BillingDocuments />
        : tab === 'Реквизиты' ? <PlatformLegal />
        : tab === 'Объявления и статус' ? <PlatformServiceAdmin />
        : tab === 'Уведомления' ? <PlatformNotifications />
        : tab === 'Журнал' ? <Audit />
        : tab === 'Администраторы' ? <Admins />
        : <Settings />}</Suspense></section></div>
    </main>);
}
