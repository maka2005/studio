export function isEmailFormat(value: string): boolean {
  return value.trim().length <= 254 && /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(value.trim())
}

// Give native forms consistent, actionable messages in the site's language.
export function installFieldFeedback() {
  const field = (target: EventTarget | null) => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement ? target : null
  const messages = () => document.documentElement.lang === 'kk'
    ? { required: 'Бұл өрісті толтырыңыз.', email: 'Поштаны name@example.com форматында енгізіңіз.', number: 'Көрсетілген аралықтағы санды енгізіңіз.', short: 'Мәтін тым қысқа.', long: 'Мәтін тым ұзын.', format: 'Өріс форматын тексеріңіз.' }
    : { required: 'Заполните это поле.', email: 'Введите почту в формате name@example.com.', number: 'Укажите число в допустимом диапазоне.', short: 'Введите больше символов.', long: 'Сократите текст.', format: 'Проверьте формат поля.' }
  const updateEmail = (el: ReturnType<typeof field>) => {
    if (el instanceof HTMLInputElement && el.type === 'email') {
      el.setCustomValidity(el.value.trim() && !isEmailFormat(el.value) ? messages().email : '')
    }
  }
  document.addEventListener('input', (e) => {
    const el = field(e.target)
    if (!el) return
    el.setCustomValidity('')
    updateEmail(el)
  }, true)
  document.addEventListener('submit', (e) => {
    if (!(e.target instanceof HTMLFormElement) || e.target.noValidate) return
    for (const el of Array.from(e.target.querySelectorAll('input[type="email"]'))) {
      if (el instanceof HTMLInputElement) updateEmail(el)
    }
    if (!e.target.checkValidity()) { e.preventDefault(); e.stopImmediatePropagation(); e.target.reportValidity() }
  }, true)
  document.addEventListener('invalid', (e) => {
    const el = field(e.target)
    if (!el) return
    const m = messages(), v = el.validity
    if (v.customError) return
    const kk = document.documentElement.lang === 'kk'
    const label = el.labels?.[0]?.textContent?.trim()
    const required = label ? (kk ? `«${label}» өрісін толтырыңыз.` : `Заполните поле «${label}».`) : m.required
    const range = el instanceof HTMLInputElement && (el.min || el.max)
      ? (kk ? `Мән ${el.min || '−∞'} және ${el.max || '∞'} аралығында болуы керек.` : `Укажите значение от ${el.min || '−∞'} до ${el.max || '∞'}.`) : m.number
    const length = v.tooShort && 'minLength' in el ? (kk ? `Кемінде ${el.minLength} таңба енгізіңіз.` : `Введите не менее ${el.minLength} символов.`)
      : v.tooLong && 'maxLength' in el ? (kk ? `Ең көбі ${el.maxLength} таңба енгізіңіз.` : `Введите не более ${el.maxLength} символов.`) : ''
    el.setCustomValidity(v.valueMissing ? required : el instanceof HTMLInputElement && el.type === 'email' ? m.email
      : v.rangeUnderflow || v.rangeOverflow ? range : v.stepMismatch || v.badInput ? m.number : length || m.format)
  }, true)
}
