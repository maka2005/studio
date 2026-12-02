# Чек-лист запуска Renvio

Основной адрес сайта — `https://renvio.tech` без `www`: он канонический, `www.renvio.tech` редиректит на него (308).
Домен куплен и подключён в Vercel; старые `*.vercel.app`-алиасы перенаправляются на основной домен.

## Домен (подключён)

- [x] Купить `renvio.tech` и подключить его в Vercel: Project → Settings → Domains.
- [x] Настроить `renvio.tech` как основной домен, `www.renvio.tech → renvio.tech` (308).
- [x] Заменить домен во всех захардкоженных местах:
  - `src/marketing/config/site.ts` → `SITE.url`
  - `scripts/prerender-marketing.mjs` → `const site` и hreflang
  - `index.html` → canonical, `hreflang`, Open Graph и Twitter
  - `public/robots.txt` → `Sitemap`
  - `public/sitemap.xml` → все `<loc>` и `image:loc`
  - `api/health.js` → запасной `origin`
  - `vercel.json` → 308-редиректы старых `*.vercel.app`-алиасов
- [x] В Supabase Auth выставлены `Site URL = https://renvio.tech` и Redirect URLs `https://renvio.tech/**`. `https://www.renvio.tech/**` оставлен в allowlist для старых писем, плюс localhost для разработки. Старые `*.vercel.app`-адреса удалены из списка. Конфигурация зафиксирована в `supabase/config.toml`, применяется командой `npx supabase config push`.
- [x] Транзакционная почта Auth отправляется с `renvio.system@renvio.tech` через `srv-plesk57.ps.kz:587` (STARTTLS). Пароль не хранится в репозитории: `supabase/config.toml` ссылается на `env(SUPABASE_AUTH_SMTP_PASS)`. Применение: `SUPABASE_AUTH_SMTP_PASS=... npx supabase config push --yes`.
- [x] Для входящей почты на `@renvio.tech`: у `mail.renvio.tech` оставлена только A → `194.39.65.15` (сервер PS.KZ, `srv-plesk57.ps.kz`), запись Vercel `216.198.79.67` удалена. MX `renvio.tech → mail.renvio.tech` правильный. Проверено внешним письмом: подтверждение Supabase пришло на `renvio.system+inbound@renvio.tech`. Пока TTL старых кэшей (до часа) не истечёт, отдельные отправители могут ещё видеть прежний адрес.
- [x] DKIM: TXT `default._domainkey.renvio.tech` опубликован (ключ RSA 2048 из Plesk), плюс `_domainkey.renvio.tech = o=-`. Проверка mail-tester: `dkim=pass (2048-bit key)`.
- [x] DMARC: TXT `_dmarc.renvio.tech = v=DMARC1; p=none; rua=mailto:renvio.system@renvio.tech`. Проверка: `dmarc=pass`. SPF проходит через `include:_spf.ps.kz` (релей `mailgate0X.ps.kz`), rDNS и блок-листы в порядке. Реальное письмо Supabase Auth на mail-tester: 8.8/10, `dkim=pass`, `spf=pass`, `dmarc=pass`.
- [ ] Остаток оценки 8.8/10 даёт шаблон Supabase (`HTML_MIME_NO_HTML_TAG`, `MIME_HTML_ONLY`, `MISSING_MID`) и возраст домена (`FROM_FMBLA_NEWDOM`). Возраст уйдёт сам; шаблон можно улучшить, задав в Supabase Auth → Email Templates полноценный HTML-документ (`<html><body>...`) вместо фрагмента. На доставку не влияет критично.
- [x] DNS проверен: `npx vercel domains inspect renvio.tech` показывает `configuration.misconfigured: false`. NS оставлены `ns1/ns2/ns3.ps.kz` намеренно: на них живут MX, SPF, DKIM, DMARC и почтовый сервер PS.KZ, а Vercel обслуживает сайт через вручную настроенные A/CNAME. Переезд NS на Vercel не обязателен и потребовал бы сначала продублировать все почтовые записи.
- [x] Проверено 2026-12-02: `https://renvio.tech/offer` → 200, canonical и hreflang указывают на `renvio.tech`, `/api/health` отдаёт JSON со статусом `operational`, CSP включён в режиме enforce.
- [x] Проверено: `https://renvio.tech/` → 200 (основной домен), `https://www.renvio.tech/` → 308 на `https://renvio.tech/`, старые `studio-hs-projects-9884e266.vercel.app` и `studio-git-main-...` → 308 на основной домен. Для этого Vercel Authentication переключён с «все домены, кроме кастомных» на «только preview»: production-URL публичны, preview-деплои по-прежнему закрыты SSO.
- [x] Проверено 2026-12-02: реальное письмо Supabase Auth (`Confirm your email address`) содержит ссылку вида `https://ezqelrhialezszepehco.supabase.co/auth/v1/verify?...&redirect_to=https://renvio.tech` — после подтверждения пользователь попадает на основной домен без `www`. Тестовый пользователь после проверки удалён.
- [x] Сайт проиндексирован и находится в Google и Яндексе (подтверждено владельцем). `sitemap.xml` доступен по адресу `https://renvio.tech/sitemap.xml`.
- [x] В Google Search Console и Яндекс Вебмастер добавлено свойство `https://renvio.tech` (без `www`), sitemap `https://renvio.tech/sitemap.xml` отправлен повторно (2026-12-02). Подтверждение владения работает через TXT-записи `google-site-verification` и `yandex-verification` на apex; `sitemap.xml` отдаёт 200 (`application/xml`), `robots.txt` — 200. Старое свойство `www` теперь только редиректит.
- [ ] Кастомные домены клиентов (enterprise) остаются за feature flag — включать отдельно после появления первого такого клиента.

## Юридическая часть

- [ ] Зарегистрировать ИП (один основатель, упрощённая система) или ТОО (если появится партнёр, корпоративные клиенты или инвестиции). С 2026 года нельзя одновременно быть на упрощённой системе в обоих статусах. Это не юридическая консультация.
- [ ] Заполнить реквизиты в `/platform/admin` → вкладка **«Реквизиты»**: оператор, БИН/ИИН (12 цифр), юридический адрес. Предупреждение на `/privacy` и `/offer` скроется автоматически — править код больше не нужно.
- [ ] Там же заполнить контакты: рабочий `email`, `phone`, `whatsapp`. Они появятся в подвале, на странице «Контакты» и в юридических документах. Запасные значения лежат в `src/marketing/config/site.ts` и используются, пока база пуста.
- [ ] Добавить реальные банковские реквизиты для перевода: сейчас форма владельца говорит, что менеджер пришлёт их после заявки — сам реквизит нигде не лежит.
- [ ] После регистрации перепроверить тексты оферты с юристом (раздел 4 — оплата и возвраты, раздел 6 — ответственность).

## Продукт и аналитика

- [x] Пробный период везде берётся из базы: `scripts/prerender-marketing.mjs` на сборке запрашивает `platform_settings.trial_days` через `public_plans` Edge Function и подставляет полученное число в статические `/pricing` и `/offer`. Запасное значение — 7 дней, только если база недоступна на этапе сборки. Проверено: в собранном HTML `7 дней`, текста «14 дней» нет.
- [ ] Применить миграцию `20261123100000_funnel_analytics_crm.sql`, задеплоить Edge `platform-admin` и frontend: без всех трёх шагов воронка в проде не заработает (изменения Edge не подхватываются автоматически при деплое Vercel).
- [ ] Воронка и UTM уже реализованы в коде: события `demo_start`, `lead_submit`, `connect`, `payment_request`, `payment_confirm`, `first_booking` пишутся в `platform_funnel_events` (платежи и первую запись фиксируют SQL-триггеры, остальные — публичные формы). UTM с первого захода хранится в `localStorage` 30 дней, без рекламных cookie. Статусы заявок: новый → демо → разговор → счёт → оплата → активный → отток. Сводка показывается в `/platform/admin` → «Заявки с сайта».
- [x] Яндекс Метрика (счётчик `114790123`) подключена в `src/lib/observability.ts` только на маркетинговых маршрутах. Локальные и preview-хосты счётчик не загружают, чтобы не засорять статистику. Политика RU/KK обновлена: cookie, Вебвизор и маскировка полей описаны. `<noscript>`-пиксель намеренно не добавлен: статический `index.html` нельзя ограничить маркетинговыми маршрутами, а SPA всё равно требует JavaScript.
- [ ] Проверить в интерфейсе Яндекс Метрики, что счётчик `114790123` получает визиты с `https://renvio.tech`, и при необходимости настроить цели (заявка, демо, оплата).
- [ ] Заполнить ключи `GA_*` и `SENTRY_*` из `.env.example`, когда появятся аккаунты. Для внешних отчётов они необязательны: воронка считается из базы и работает без них; `trackEvent()` намеренно не дублирует события в GA/Яндекс.
- [ ] Заменить пилотные сценарии на главной (`src/marketing/components/cases/CasesSection.tsx`) реальными кейсами с цифрами после первых 10 подключений. Сейчас текст честно помечает, что это не отзывы.
- [ ] Проверить, что push-уведомления на телефон стабильно доходят на реальных устройствах (VAPID-ключи уже в проде); по результату убрать пометку «push пока тестируем» с главной.
- [ ] Telegram-напоминания: webhook уже настроен, повторно проверять не требуется, пока не сменится `TELEGRAM_BOT_TOKEN`.

## Что уже сделано (не забывать при переезде)

- Миграции `20261122200000_business_plan.sql` и `20261122210000_manual_payment_requests.sql` применены к Supabase.
- Три тарифа: START 15 000 ₸, PRO 25 000 ₸, BUSINESS 49 000 ₸; лимиты PRO намеренно не уменьшались.
- `/offer` и `/privacy` работают на RU/KK, prerender, sitemap, `x-default` и rewrites в Vercel настроены.
- Ручная оплата: заявка владельца → подтверждение админом → активация подписки.
- Прод-смок 31/31 на `https://renvio.tech` (2026-12-01), мобильные 390/360/320px без горизонтальной прокрутки.
