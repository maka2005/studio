import { createContext, useCallback, useContext, useEffect, useRef } from 'react'

export type SaveAction = { id: string; label: string; changed: boolean; dirty: boolean; saving: boolean; save: () => unknown | Promise<unknown> }
type SaveRegistry = { register: (action: SaveAction | null, id: string) => void; setDraft: (id: string, present: boolean) => void }
export const SaveContext = createContext<SaveRegistry | null>(null)
export const UnsavedContext = createContext(false)

const draftKey = (id: string) => `renvio-owner-draft:${id}`

export function useOwnerSaveAction(
  id: string,
  label: string,
  dirty: boolean,
  saving: boolean,
  onSave: () => unknown | Promise<unknown>,
  draft?: string,
  restoreDraft?: (value: string) => void,
  canSave = true,
) {
  const context = useContext(SaveContext)
  const saveRef = useRef(onSave)
  const restoreRef = useRef(restoreDraft)
  const skipSync = useRef(false)
  saveRef.current = onSave
  restoreRef.current = restoreDraft
  const stableSave = useCallback(() => saveRef.current(), [])
  useEffect(() => {
    if (!context) return
    context.register({ id, label, changed: dirty, dirty: dirty && canSave, saving, save: stableSave }, id)
    return () => context.register(null, id)
  }, [canSave, context, dirty, id, label, saving, stableSave])
  useEffect(() => {
    if (!context || !restoreRef.current) return
    let stored: string | null = null
    try { stored = window.localStorage.getItem(draftKey(id)) } catch { /* storage can be disabled */ }
    if (stored !== null && restoreRef.current) {
      skipSync.current = true
      context.setDraft(id, true)
      restoreRef.current(stored)
    }
  }, [context, id])
  useEffect(() => {
    if (!context || draft === undefined) return
    if (skipSync.current) {
      skipSync.current = false
      return
    }
    try {
      if (dirty) {
        window.localStorage.setItem(draftKey(id), draft)
        context.setDraft(id, true)
      } else {
        window.localStorage.removeItem(draftKey(id))
        context.setDraft(id, false)
      }
    } catch { /* saving still works when browser storage is unavailable */ }
  }, [context, dirty, draft, id])
}

export function useOwnerHasUnsavedChanges() {
  return useContext(UnsavedContext)
}
