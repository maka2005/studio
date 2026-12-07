const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined

/** Капча включается, только если задан ключ сайта (и на сервере TURNSTILE_SECRET_KEY). */
export const turnstileEnabled = Boolean(SITE_KEY)

export { SITE_KEY }
