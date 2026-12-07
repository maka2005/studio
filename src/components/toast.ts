export type ToastKind = 'ok' | 'warn' | 'err'

export type Toast = { id: number; text: string; kind: ToastKind }

export const TOAST_EVENT = 'renvio-toast'

let toastId = 0

/** Показать всплывающее уведомление (в правом верхнем углу). */
export function notify(text: string, kind: ToastKind = 'ok') {
  window.dispatchEvent(new CustomEvent<Toast>(TOAST_EVENT, { detail: { id: ++toastId, text, kind } }))
}
