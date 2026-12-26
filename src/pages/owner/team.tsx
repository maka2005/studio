import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { owner } from '../../lib/api'
import { errText } from '../../lib/api'
import { fromZonedTime } from 'date-fns-tz'
import type { Business } from '../../lib/tenant'
import { businessTerms, isAutoBusiness } from '../../lib/businessTypes'
import { useOwnerSaveAction } from './save-dock.context'
import { EmailField } from '../../components/EmailField'
import { isEmailFormat } from '../../lib/fieldFeedback'

export function TeamAccess({ b, canManageManagers = true }: { b: Business; canManageManagers?: boolean }) {
  const isAuto = isAutoBusiness(b.business_type)
  const resourceName = businessTerms(b.business_type).resource
  const qc=useQueryClient(); const people=useQuery({queryKey:['owner','team',b.slug],queryFn:()=>owner.team(b.slug,'list')});
  const resources=useQuery({queryKey:['owner','resources',b.slug],queryFn:()=>owner.resources(b.slug)});
  const [email,setEmail]=useState(''); const [role,setRole]=useState<'manager'|'staff'>('staff'); const [resource,setResource]=useState(''); const [notice,setNotice]=useState('');
  const [credentials,setCredentials]=useState<{email:string;password:string}|null>(null);
  const refresh=()=>{void qc.invalidateQueries({queryKey:['owner','team',b.slug]})};
  const create=useMutation({mutationFn:()=>owner.team(b.slug,'create',{email:email.trim(),role,resource_id:role==='staff'?resource:null}),onSuccess:(data)=>{setNotice(data.created?'Аккаунт создан. Передайте сотруднику временный пароль лично.':'Почта уже зарегистрирована: доступ выдан, сотрудник входит со своим паролем.');if(data.temporary_password)setCredentials({email:email.trim(),password:data.temporary_password});setEmail('');refresh()},onError:(e)=>setNotice(errText(e))});
  const save=useMutation({mutationFn:(x:{user_id:string;role:'manager'|'staff';resource_id:string|null})=>owner.team(b.slug,'set_role',x),onSuccess:()=>{setNotice('Доступ обновлён.');refresh()},onError:e=>setNotice(errText(e))});
  const remove=useMutation({mutationFn:(id:string)=>owner.team(b.slug,'remove',{user_id:id}),onSuccess:()=>{setNotice('Доступ сотрудника отозван.');refresh()},onError:e=>setNotice(errText(e))});
  const reset=useMutation({mutationFn:(id:string)=>owner.teamAction(b.slug,'reset_password',{user_id:id}),onSuccess:(data, id)=>{const member=people.data?.members.find(x=>x.user_id===id);if(data.temporary_password&&member)setCredentials({email:member.email,password:data.temporary_password});setNotice(data.audit_pending?'Пароль изменён. Событие аудита ожидает записи; сообщите администратору.':'Создан новый временный пароль. Старый пароль больше не действует.')},onError:e=>setNotice(errText(e))});
  const createDirty=!!email.trim()
  const validEmail=isEmailFormat(email)
  useOwnerSaveAction(`team-create:${b.slug}`,'Новый доступ сотрудника',createDirty,create.isPending,()=>create.mutateAsync(),JSON.stringify([email,role,resource]),(raw)=>{try{const [draftEmail,draftRole,draftResource]=JSON.parse(raw) as [string,'manager'|'staff',string];setEmail(draftEmail);setRole(draftRole);setResource(draftResource)}catch{/* discard malformed local draft */}},validEmail&&(role!=='staff'||!!resource))
  return <div className="col"><div className="admin-subheading"><div><h2>Доступ сотрудников</h2><p className="muted small">Сотрудник входит по почте и паролю. Система не отправляет письма и коды.</p></div></div>
    <div className="card col"><b>Добавить сотрудника</b><label className="muted small" htmlFor="team-email">Почта сотрудника</label><EmailField id="team-email" className="field" required autoComplete="off" value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@example.com"/>
      <label className="muted small">Роль</label><select className="field" value={role} onChange={e=>setRole(e.target.value as 'manager'|'staff')}><option value="staff">{isAuto ? 'Сотрудник — только свой пост и записи' : `Сотрудник — только свои записи${resourceName === 'мастер' ? ' и график' : ''}`}</option>{canManageManagers&&<option value="manager">Менеджер — записи и рабочие разделы</option>}</select>
      {role==='staff'&&<><label className="muted small">{isAuto ? 'Рабочий пост' : resourceName === 'мастер' ? 'Мастер' : 'Специалист'}</label><select className="field" value={resource} onChange={e=>setResource(e.target.value)}><option value="">Выберите {resourceName}</option>{resources.data?.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></>}
      {notice&&<p className="muted small" role="status">{notice}</p>}
      {credentials&&<div className="card col"><b>Временный пароль — сохраните сейчас</b><span>Логин: {credentials.email}</span><code>{credentials.password}</code><p className="muted small">Показывается только один раз. Передайте пароль лично. При первом входе сотрудник задаст новый.</p><button className="btn ghost mini" onClick={async()=>{try{await navigator.clipboard.writeText(`Логин: ${credentials.email}\nВременный пароль: ${credentials.password}`);setCredentials(null);setNotice('Данные скопированы. Передайте их сотруднику лично.')}catch{setNotice('Скопируйте пароль вручную и передайте сотруднику лично.')}}}>Скопировать и скрыть</button></div>}
      {role==='staff'&&validEmail&&!resource&&<p className="muted small">Выберите рабочее место сотрудника.</p>}
      <button className="btn mini" disabled={create.isPending||!validEmail||(role==='staff'&&!resource)} onClick={()=>{setNotice('');setCredentials(null);create.mutate()}}>{create.isPending?'Создаём аккаунт…':'Создать доступ'}</button>
    </div>
    <div className="admin-list-heading"><div><h2>Сотрудники</h2></div><button className="btn ghost mini" onClick={refresh}>Обновить</button></div>
    {people.isPending?<p className="muted">Загружаем…</p>:people.isError?<p className="err">Не удалось загрузить сотрудников. <button className="link" onClick={()=>void people.refetch()}>Повторить</button></p>:(people.data?.members??[]).length===0?<p className="muted">Пока нет добавленных сотрудников.</p>:(people.data?.members??[]).map(m=><TeamMemberRow key={m.user_id} member={m} resources={resources.data??[]} canManageManagers={canManageManagers} resourceLabel={resourceName} onSave={x=>save.mutateAsync(x)} onRemove={()=>{if(window.confirm(`Отозвать доступ для ${m.email}?`))remove.mutate(m.user_id)}} onReset={()=>reset.mutate(m.user_id)} busy={save.isPending||remove.isPending||reset.isPending}/>)}
  </div>
}
function TeamMemberRow({member,resources,onSave,onRemove,onReset,canManageManagers,busy,resourceLabel}:{member:{user_id:string;email:string;role:'manager'|'staff';resource_id:string|null;resource_name:string|null};resources:{id:string;name:string}[];onSave:(x:{user_id:string;role:'manager'|'staff';resource_id:string|null})=>void;onRemove:()=>void;onReset:()=>void;canManageManagers:boolean;busy:boolean;resourceLabel:string}){
  const [role,setRole]=useState(member.role);const [resource,setResource]=useState(member.resource_id??'');
  const [savedDraft,setSavedDraft]=useState(()=>JSON.stringify([member.role,member.role==='staff'?member.resource_id??'':'']));
  const activeResource=role==='staff'?resource:''
  const dirty=JSON.stringify([role,activeResource])!==savedDraft;
  const saveMember=async()=>{await onSave({user_id:member.user_id,role,resource_id:role==='staff'?resource:null});setSavedDraft(JSON.stringify([role,activeResource]))};
  useOwnerSaveAction(`team-member:${member.user_id}`,`Доступ: ${member.email}`,dirty,busy,saveMember,JSON.stringify([role,resource]),(raw)=>{try{const [draftRole,draftResource]=JSON.parse(raw) as ['manager'|'staff',string];setRole(draftRole);setResource(draftResource)}catch{/* discard malformed local draft */}},!(role==='staff'&&!resource));
  return <div className="card col"><b>{member.email}</b><div className="row wrap"><select className="field" value={role} onChange={e=>setRole(e.target.value as 'manager'|'staff')}><option value="staff">Сотрудник</option>{canManageManagers&&<option value="manager">Менеджер</option>}</select>{role==='staff'&&<select className="field" value={resource} onChange={e=>setResource(e.target.value)}><option value="">Выберите {resourceLabel}</option>{resources.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select>}<button className="btn ghost mini" disabled={busy||(role==='staff'&&!resource)||!dirty} onClick={()=>void saveMember()}>Сохранить</button><button className="btn ghost mini" disabled={busy} onClick={onReset}>Выдать новый пароль</button><button className="btn danger mini" disabled={busy} onClick={onRemove}>Отозвать доступ</button></div></div>
}

export function TeamResources({b}:{b:Business}) {
  const terms = businessTerms(b.business_type)
  const qc=useQueryClient();
  const q=useQuery({queryKey:['owner','resources',b.slug],queryFn:()=>owner.resources(b.slug)});
  const [name,setName]=useState('');
  const [msg,setMsg]=useState<string|null>(null);
  const [saved,setSaved]=useState(false);
  const [blockResource,setBlockResource]=useState('');
  const [blockFrom,setBlockFrom]=useState('');
  const [blockTo,setBlockTo]=useState('');
  const [blockMsg,setBlockMsg]=useState<string|null>(null);
  const [blockOk,setBlockOk]=useState(false);
  const refresh=()=>{void qc.invalidateQueries({queryKey:['owner','resources',b.slug]});void qc.invalidateQueries({queryKey:['owner','bookings',b.slug]});void qc.invalidateQueries({queryKey:['owner','report-bookings',b.slug]});void qc.invalidateQueries({queryKey:['slots',b.slug]})};
  const add=useMutation({mutationFn:()=>owner.upsertResource(b.slug,null,name.trim()),onSuccess:()=>{setName('');setMsg(null);setSaved(true);refresh()},onError:e=>{setSaved(false);setMsg(errText(e))}});
  useOwnerSaveAction(`resource-create:${b.slug}`,'Новое рабочее место',!!name.trim(),add.isPending,()=>add.mutateAsync(),name,(raw)=>setName(raw),!!name.trim())
  const block=useMutation({mutationFn:()=>{
    if(!blockResource||!blockFrom||!blockTo) throw new Error('bad_range');
    const start=fromZonedTime(blockFrom,b.timezone);
    const end=fromZonedTime(blockTo,b.timezone);
    if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start) throw new Error('Конец блокировки должен быть позже начала.');
    return owner.block(b.slug,blockResource,start.toISOString(),end.toISOString());
  },onSuccess:()=>{setBlockMsg(null);setBlockOk(true);setBlockFrom('');setBlockTo('');refresh()},onError:e=>{setBlockOk(false);setBlockMsg(errText(e))}});
  const isAuto = isAutoBusiness(b.business_type)
  return <div className="col">
    <div className="admin-subheading"><div><h2>{terms.resourceTitle}</h2><p className="muted small">{isAuto ? 'Рабочие посты, к которым привязываются записи и доступность.' : `${terms.resourcePlural[0]?.toLocaleUpperCase('ru')}${terms.resourcePlural.slice(1)}, к которым привязываются записи и доступность.`}</p></div></div>
    {q.isPending?<p className="muted">Загрузка…</p>:q.isError?<p className="err">Не удалось загрузить ресурсы. <button className="link" onClick={()=>void q.refetch()}>Повторить</button></p>:q.data.map((r)=><TeamResourceRow key={r.id} b={b} resource={r} onSaved={refresh}/>)}
    <div className="card col">
      <b>Добавить {isAuto ? 'рабочее место' : terms.resource}</b>
      <input className="field" maxLength={80} placeholder={`Например: ${isAuto ? 'Пост 1' : terms.resource === 'мастер' ? 'Мастер 1' : 'Специалист 1'}`} value={name} onChange={e=>{setName(e.target.value);setSaved(false);setMsg(null)}}/>
      {msg&&<p className="err small">{msg}</p>}
      {saved&&<p className="muted small" role="status">Добавлено.</p>}
      <button className="btn" disabled={add.isPending||!name.trim()} onClick={()=>add.mutate()}>{add.isPending?'Добавление…':'Добавить'}</button>
    </div>
    <div className="card col">
      <b>Закрыть время {terms.resource === 'пост' ? 'рабочего поста' : terms.resource === 'мастер' ? 'мастера' : 'специалиста'}</b>
      <p className="muted small">Укажите отпуск, выходной или другое время, когда запись недоступна. В этот период клиенты не увидят свободные окна.</p>
      <label className="muted small">{terms.resource === 'пост' ? 'Рабочий пост' : terms.resource === 'мастер' ? 'Мастер' : 'Специалист'}</label>
      <select className="field" value={blockResource} onChange={e=>{setBlockResource(e.target.value);setBlockOk(false);setBlockMsg(null)}}>
        <option value="">Выберите {terms.resource}</option>
        {(q.data??[]).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
      <div className="row wrap" style={{gap:8}}>
        <label className="col muted small">Начало<input className="field" type="datetime-local" value={blockFrom} onChange={e=>{setBlockFrom(e.target.value);setBlockOk(false)}} /></label>
        <label className="col muted small">Конец<input className="field" type="datetime-local" value={blockTo} onChange={e=>{setBlockTo(e.target.value);setBlockOk(false)}} /></label>
      </div>
      {blockFrom&&blockTo&&blockTo<=blockFrom&&<p className="err small" role="alert">Конец блокировки должен быть позже начала.</p>}
      {blockMsg&&<p className="err small">{blockMsg}</p>}
      {blockOk&&<p className="muted small" role="status">Блокировка добавлена.</p>}
      <button className="btn ghost" disabled={block.isPending||!blockResource||!blockFrom||!blockTo||blockTo<=blockFrom} onClick={()=>block.mutate()}>{block.isPending?'Сохранение…':'Заблокировать время'}</button>
    </div>
  </div>
}

function TeamResourceRow({b,resource,onSaved}:{b:Business;resource:{id:string;name:string};onSaved:()=>void}) {
  const [name,setName]=useState(resource.name);const [msg,setMsg]=useState<string|null>(null);
  const save=useMutation({mutationFn:()=>owner.upsertResource(b.slug,resource.id,name.trim()),onSuccess:()=>{setMsg(null);onSaved()},onError:e=>setMsg(errText(e))});
  const [savedName,setSavedName]=useState(resource.name)
  const dirty=name.trim()!==savedName
  const saveName=async()=>{await save.mutateAsync();setSavedName(name.trim())}
  const remove=useMutation({mutationFn:()=>owner.deleteResource(b.slug,resource.id),onSuccess:()=>{setMsg(null);onSaved()},onError:e=>setMsg(errText(e))});
  useOwnerSaveAction(`resource:${b.slug}:${resource.id}`,`Рабочее место: ${name || 'без названия'}`,dirty,save.isPending,saveName,name,(raw)=>setName(raw),!!name.trim())
  return <div className="card col"><div className="row wrap"><input className="field" aria-label="Название рабочего ресурса" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/><button className="btn ghost mini" disabled={save.isPending||!dirty||!name.trim()} onClick={()=>void saveName()}>{save.isPending?'Сохраняем…':'Сохранить'}</button><button className="btn ghost mini" disabled={remove.isPending} onClick={()=>{if(window.confirm(`Удалить «${resource.name}»?`))remove.mutate()}}>{remove.isPending?'Удаляем…':'Удалить'}</button></div>{msg&&<p className="err small" role="alert">{msg}</p>}</div>
}

