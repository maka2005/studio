import { useId, useState, type InputHTMLAttributes } from 'react'
import { isEmailFormat } from '../lib/fieldFeedback'

export function EmailField({ id, value, onBlur, onInvalid, required, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const [touched, setTouched] = useState(false)
  const text = String(value ?? '').trim()
  const kk = document.documentElement.lang === 'kk'
  const error = !text && required ? (kk ? 'Поштаны енгізіңіз.' : 'Введите почту.')
    : text && !isEmailFormat(text) ? (kk ? 'Поштаны name@example.com форматында енгізіңіз.' : 'Введите почту в формате name@example.com.') : ''
  const show = touched && !!error
  return <>
    <input {...props} id={fieldId} type="email" value={value} required={required}
      aria-invalid={show || undefined} aria-describedby={show ? `${fieldId}-error` : undefined}
      onBlur={(e) => { setTouched(true); onBlur?.(e) }} onInvalid={(e) => { setTouched(true); onInvalid?.(e) }} />
    {show && <span id={`${fieldId}-error`} className="err small" role="alert">{error}</span>}
  </>
}
