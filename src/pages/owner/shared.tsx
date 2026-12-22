import { useState, type ReactNode } from 'react';
import { downloadOwnerExport } from '../../lib/ownerSession';

export const Err = ({ m }: { m: string | null }) =>
  m ? (
    <p role="alert" className="err">
      {m}
    </p>
  ) : null

export type OwnerFormIssue = { field: string; message: string; targetId: string }

export function FormErrorSummary({ issues }: { issues: OwnerFormIssue[] }) {
  if (!issues.length) return null
  const focus = (id: string) => {
    const target = document.getElementById(id) as HTMLElement | null
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    target?.focus({ preventScroll: true })
  }
  return <div className="owner-form-errors" role="alert" aria-live="assertive">
    <b>Проверьте перед сохранением:</b>
    <ul>{issues.map((issue) => <li key={issue.targetId}><button type="button" onClick={() => focus(issue.targetId)}>{issue.field}: {issue.message} · Исправить</button></li>)}</ul>
  </div>
}

export function ExportButton({ slug }: { slug: string }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async () => {
    setBusy(true); setErr('')
    try { await downloadOwnerExport(slug) }
    catch (e) { setErr((e as Error).message === 'rate_limited' ? 'Слишком много выгрузок, попробуйте позже.' : 'Не удалось сформировать выгрузку. Попробуйте ещё раз.') }
    finally { setBusy(false) }
  }
  return (
    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
      <button className="btn ghost mini" onClick={run} disabled={busy}>{busy ? 'Готовим копию…' : 'Скачать копию данных'}</button>
      {err && <span className="err small" role="alert">{err}</span>}
    </div>
  )
}

export function MoreMenu({label,children}:{label:string;children:ReactNode}) {
  return <details className="admin-more-menu"><summary aria-label={label} title={label}>⋯</summary><div className="admin-more-panel">{children}</div></details>
}
