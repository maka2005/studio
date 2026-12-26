// Parse only complete values. Number('') and Number('1e3') are unsuitable for form fields.
export function formInteger(value: string, min: number, max: number): number | null {
  const text = value.trim()
  if (!/^\d+$/.test(text)) return null
  const number = Number(text)
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null
}

export function formMoneyCents(value: string): number | null {
  const text = value.trim().replace(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null
  const [whole = '0', fraction = ''] = text.split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents <= 2147483647 ? cents : null
}

export function textLength(value: string, min: number, max: number): boolean {
  const length = value.trim().length
  return length >= min && length <= max
}
