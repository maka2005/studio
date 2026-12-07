import { useState, type FormEvent, type ReactNode } from 'react';
import { PHASE, PAY, iso, type Row, type usePlatformFilters } from './shared.logic';

export const Badge = ({ phase }: { phase: string }) => <span className={`pf-badge pf-${phase}`}>{PHASE[phase] ?? PAY[phase] ?? 'Статус не распознан'}</span>;

export const State = ({ err, loading }: { err: string; loading: boolean }) => (err ? <p className="err">{err}</p> : loading ? <p className="muted">Загрузка…</p> : null);

export const Table = ({ head, children }: { head: string[]; children: ReactNode }) => (
  <div className="pf-scroll"><table className="pf-table"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>);

export function FilterBar<T extends Record<string, string>>({
  filters, storageKey, children, onExport,
}: {
  filters: ReturnType<typeof usePlatformFilters<T>>;
  storageKey: string;
  children?: ReactNode;
  onExport?: () => void;
}) {
  const names = Object.keys(filters.presets);
  return <div className="row wrap">
    {children}
    <button className="pf-action-secondary" onClick={() => { const name = window.prompt('Название сохранённого фильтра'); if (name) filters.savePreset(name); }}>Сохранить фильтр</button>
    {names.length > 0 && <select className="field" value="" onChange={(e) => { filters.applyPreset(e.target.value); e.target.value = ''; }} aria-label={`Сохранённые фильтры ${storageKey}`}>
      <option value="">Сохранённые фильтры…</option>
      {names.map((name) => <option key={name} value={name}>{name}</option>)}
    </select>}
    {names.length > 0 && <select className="field" value="" onChange={(e) => { if (e.target.value) filters.removePreset(e.target.value); e.target.value = ''; }} aria-label="Удалить сохранённый фильтр">
      <option value="">Удалить фильтр…</option>
      {names.map((name) => <option key={name} value={name}>{name}</option>)}
    </select>}
    <button className="pf-action-secondary" onClick={filters.reset}>Сбросить</button>
    {onExport && <button className="pf-action-secondary" onClick={onExport}>Скачать CSV</button>}
  </div>;
}

export function SubscriptionActionModal({type,subscription,initialPlan='START',initialDate='',onClose,onSubmit}:{type:string;subscription:Row;initialPlan?:string;initialDate?:string;onClose:()=>void;onSubmit:(data:Row)=>Promise<void>}){
  const [reason,setReason]=useState('');const [plan,setPlan]=useState(initialPlan);const [date,setDate]=useState(initialDate);const [busy,setBusy]=useState(false);
  const title=type==='suspend'?'Приостановить подписку':type==='cancel'?'Отменить подписку':type==='change_plan'?'Сменить тариф':'Изменить дату окончания';
  const submit=async(e:FormEvent)=>{e.preventDefault();if(['suspend','cancel'].includes(type)&&reason.trim().length<3)return;if(type==='set_dates'&&!date)return;setBusy(true);try{await onSubmit(type==='suspend'||type==='cancel'?{reason:reason.trim()}:type==='change_plan'?{plan_code:plan}:{ends_at:iso(date)})}finally{setBusy(false)}};
  return <div className="pf-modal-backdrop"><form className="pf-modal card col" role="dialog" aria-modal="true" onSubmit={e=>void submit(e)}><h2>{title}</h2><p className="muted small">{subscription.name??subscription.slug??'Организация'} · {subscription.plan_code??''}</p>{type==='change_plan'?<label className="pf-label">Тариф<select className="field" value={plan} onChange={e=>setPlan(e.target.value)}><option>START</option><option>PRO</option><option>BUSINESS</option><option>LEGACY</option></select></label>:type==='set_dates'?<label className="pf-label">Дата окончания<input className="field" type="date" value={date} onChange={e=>setDate(e.target.value)} required/></label>:<label className="pf-label">Причина<textarea className="field" rows={3} maxLength={500} minLength={3} value={reason} onChange={e=>setReason(e.target.value)} required/></label>}<div className="row wrap"><button className="pf-action-primary" disabled={busy}>{busy?'Сохраняем…':'Подтвердить'}</button><button type="button" className="pf-action-secondary" onClick={onClose}>Отмена</button></div></form></div>
}
