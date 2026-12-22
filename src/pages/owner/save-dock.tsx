import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { SaveContext, UnsavedContext, type SaveAction } from './save-dock.context'

export function OwnerSaveDockProvider({ children }: { children: ReactNode }) {
  const [actions, setActions] = useState<Record<string, SaveAction>>({})
  const [drafts, setDrafts] = useState<Set<string>>(() => new Set())
  const [error, setError] = useState<string | null>(null)
  const [dockVisible, setDockVisible] = useState(false)
  const [dockExiting, setDockExiting] = useState(false)
  const register = useCallback((action: SaveAction | null, id: string) => {
    setActions((current) => {
      if (!action) {
        if (!current[id]) return current
        const next = { ...current }
        delete next[id]
        return next
      }
      const old = current[id]
      if (old && old.label === action.label && old.changed === action.changed && old.dirty === action.dirty && old.saving === action.saving && old.save === action.save) return current
      return { ...current, [id]: action }
    })
  }, [])
  const setDraft = useCallback((id: string, present: boolean) => {
    setDrafts((current) => {
      if (current.has(id) === present) return current
      const next = new Set(current)
      if (present) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const contextValue = useMemo(() => ({ register, setDraft }), [register, setDraft])
  const pending = Object.values(actions).filter((action) => action.dirty)
  const saving = pending.some((action) => action.saving)
  const hasUnsaved = Object.values(actions).some((action) => action.changed)
  const hasAnyUnsaved = pending.length > 0 || drafts.size > 0
  useEffect(() => {
    if (!hasAnyUnsaved) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasAnyUnsaved])
  useEffect(() => {
    if (pending.length > 0) {
      setDockVisible(true)
      setDockExiting(false)
      return
    }
    if (!dockVisible) return
    setDockExiting(true)
    const timer = window.setTimeout(() => {
      setDockVisible(false)
      setDockExiting(false)
      setError(null)
    }, 190)
    return () => window.clearTimeout(timer)
  }, [dockVisible, pending.length])
  const saveAll = async () => {
    if (saving) return
    setError(null)
    for (const action of pending) {
      try {
        await action.save()
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Не удалось сохранить изменения')
        return
      }
    }
  }
  return <SaveContext.Provider value={contextValue}><UnsavedContext.Provider value={hasUnsaved}>
    {children}
    {dockVisible && <aside className={`owner-save-dock${dockExiting ? ' is-exiting' : ''}`} aria-label="Несохранённые изменения">
      <div className="owner-save-dock__copy" aria-live="polite">
        <strong>{dockExiting ? 'Сохранено' : error ? 'Не удалось сохранить' : 'Есть несохранённые изменения'}</strong>
        <span>{error ?? (pending.length === 1 ? pending[0]?.label : pending.length > 1 ? `${pending.length} раздела` : 'Все изменения сохранены')}</span>
      </div>
      <button className="btn owner-save-dock__button" type="button" disabled={saving || dockExiting || pending.length === 0} onClick={() => void saveAll()}>
        {dockExiting ? 'Готово' : saving ? 'Сохраняем…' : pending.length > 1 ? 'Сохранить всё' : 'Сохранить'}
      </button>
    </aside>}
  </UnsavedContext.Provider></SaveContext.Provider>
}
