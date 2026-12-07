import { useState, type ReactNode } from 'react';
import { downloadOwnerExport } from '../../lib/ownerSession';

export const Err = ({ m }: { m: string | null }) =>
  m ? (
    <p role="alert" className="err">
      {m}
    </p>
  ) : null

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
