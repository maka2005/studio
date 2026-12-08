import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distIndex = path.join(root, 'dist', 'index.html');
const site = 'https://renvio.tech';
// Запасное значение, если база недоступна на этапе сборки. В проде срок приходит из platform_settings.trial_days.
const fallbackTrialDays = 7;

function envFileValue(name) {
  for (const file of ['.env.local', '.env']) {
    try {
      const line = fs
        .readFileSync(path.join(root, file), 'utf8')
        .split(/\r?\n/)
        .find((item) => item.startsWith(`${name}=`));
      if (line) return line.slice(name.length + 1).trim().replace(/^['"]|['"]$/g, '');
    } catch {
      // Файла нет — читаем следующий источник.
    }
  }
  return '';
}

function setting(name) {
  return process.env[name] || envFileValue(name);
}

/** «1 день», «3 дня», «7 дней» — так же, как в src/marketing/lib/trial.ts. */
function daysText(n) {
  const m10 = n % 10;
  const m100 = n % 100;
  const word =
    m10 === 1 && m100 !== 11
      ? 'день'
      : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)
        ? 'дня'
        : 'дней';
  return `${n} ${word}`;
}

/** Срок пробного периода из базы: platform_settings.trial_days через public_plans. */
async function loadTrialDays() {
  const url = (setting('SUPABASE_URL') || setting('VITE_SUPABASE_URL')).replace(/\/+$/, '');
  const anon = setting('SUPABASE_ANON_KEY') || setting('VITE_SUPABASE_ANON_KEY');
  if (!url || !anon) {
    console.warn(`prerender: Supabase env не задан, trial_days = ${fallbackTrialDays}`);
    return fallbackTrialDays;
  }
  try {
    const response = await fetch(`${url}/functions/v1/platform-admin`, {
      method: 'POST',
      headers: {
        apikey: anon,
        Authorization: `Bearer ${anon}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'public_plans' }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = await response.json();
    const days = Number(json?.trial_days);
    if (Number.isInteger(days) && days >= 1 && days <= 60) return days;
    throw new Error(`некорректное значение trial_days: ${json?.trial_days}`);
  } catch (error) {
    console.warn(
      `prerender: не удалось получить trial_days (${error.message}), используем ${fallbackTrialDays}`,
    );
    return fallbackTrialDays;
  }
}

const trialText = daysText(await loadTrialDays());
const routes = [
  {
    route: '/',
    file: null,
    title: 'Renvio — онлайн-запись и календарь для сервисов в Казахстане',
    description: 'Онлайн-запись клиентов, календарь команды, услуги и отчёты в одном кабинете. Renvio помогает СТО, автомойкам, детейлингу и другим сервисам управлять расписанием.',
    h1: 'Запись на услугу без звонков и таблиц',
    body: `<p>Renvio принимает записи 24/7, показывает загрузку специалистов и напоминает клиентам о визите. Один кабинет для записей, услуг, сотрудников и отчётов — от СТО до барбершопов.</p>
<ul><li><a href="/features">Возможности</a></li><li><a href="/pricing">Тарифы</a></li><li><a href="/contact">Подключить сервис</a></li><li><a href="/privacy">Политика конфиденциальности</a></li><li><a href="/offer">Публичная оферта</a></li></ul>`,
  },
  {
    route: '/features',
    file: path.join(root, 'dist', 'features', 'index.html'),
    title: 'Возможности Renvio — онлайн-запись и управление для сервисов',
    description: 'Онлайн-запись, календарь, услуги, цены, сотрудники, права доступа, аналитика и промокоды в одной системе для сервисов с записью по времени.',
    h1: 'Возможности Renvio',
    body: `<p>Всё для сервисов с записью по времени — от СТО, детейлинга и автомоек до шиномонтажа и барбершопов.</p>
<ul><li>Онлайн-запись клиентов 24/7</li><li>Календарь и расписание сотрудников</li><li>Услуги, категории и цены</li><li>Права доступа и обработка записей</li><li>Telegram-напоминания и лист ожидания</li><li>Промокоды, скидки, аналитика и отчёты</li></ul>
<p><a href="/pricing">Посмотреть тарифы</a> · <a href="/contact">Оставить заявку</a></p>`,
  },
  {
    route: '/pricing',
    file: path.join(root, 'dist', 'pricing', 'index.html'),
    title: 'Тарифы Renvio — START, PRO и BUSINESS для сервисов',
    description: 'START, PRO и BUSINESS включают онлайн-запись, календарь и аналитику. Разница — в лимитах сотрудников, услуг, точек и записей. Цены указаны в тенге за месяц.',
    h1: 'Тарифы Renvio',
    body: `<p>Одинаковые возможности, разные лимиты. START подойдёт небольшому сервису, PRO — команде с несколькими мастерами, BUSINESS — сети точек.</p>
<ul><li><strong>START</strong> — 15 000 ₸/мес: 1 точка, до 3 сотрудников, 20 услуг и 300 записей в месяц.</li><li><strong>PRO</strong> — 25 000 ₸/мес: до 5 точек, 15 сотрудников, 100 услуг и 3 000 записей в месяц.</li><li><strong>BUSINESS</strong> — 49 000 ₸/мес: без ограничений по точкам, сотрудникам, услугам и записям, приоритетная поддержка.</li></ul>
<p>Пробный период ${trialText} бесплатно, доступ — сразу после подключения. Оплата безналичным переводом после пробного периода.</p>
<p><a href="/contact">Подключить Renvio</a> · <a href="/features">Возможности</a></p>`,
  },
  {
    route: '/offer',
    file: path.join(root, 'dist', 'offer', 'index.html'),
    title: 'Публичная оферта — Renvio',
    description: 'Условия подключения и оплаты подписки Renvio: акцепт, тарифы, порядок безналичного перевода, права и обязанности сторон.',
    h1: 'Публичная оферта на подключение к сервису Renvio',
    body: `<p>Документ определяет порядок предоставления доступа к сервису Renvio и оплаты подписки. Акцептом оферты считается заявка на подключение, регистрация организации или оплата подписки.</p>
<p>Оплата производится безналичным переводом на реквизиты, направленные менеджером. Подписка активируется после поступления средств. Новым клиентам предоставляется бесплатный пробный период ${trialText}.</p>
<p>Полный текст оферты с актуальными реквизитами оператора и контактами доступен при открытии страницы в браузере.</p>
<p><a href="/">На главную</a> · <a href="/privacy">Политика конфиденциальности</a> · <a href="/contact">Контакты</a></p>`,
  },
  {
    route: '/contact',
    file: path.join(root, 'dist', 'contact', 'index.html'),
    title: 'Заявка на подключение и демонстрация Renvio',
    description: 'Оставьте заявку на подключение Renvio или запишитесь на демонстрацию. Свяжемся с вами в ближайшее время.',
    h1: 'Подключить Renvio для сервиса с записью по времени',
    body: `<p>Оставьте заявку — мы свяжемся с вами, покажем систему и поможем настроить услуги, цены и сотрудников.</p>
<p>На странице доступны форма заявки, подключение организации и контакты.</p>
<p><a href="/pricing">Тарифы</a> · <a href="/features">Возможности</a></p>`,
  },
  {
    route: '/privacy',
    file: path.join(root, 'dist', 'privacy', 'index.html'),
    title: 'Политика конфиденциальности — Renvio',
    description: 'Как Renvio обрабатывает персональные данные, оставленные в заявке на подключение или демонстрацию.',
    h1: 'Политика конфиденциальности',
    body: `<p>Как Renvio обрабатывает персональные данные, оставленные в заявке на подключение или демонстрацию.</p>
<p>Полный актуальный текст политики доступен на этой странице при открытии в браузере.</p>
<p><a href="/">На главную</a> · <a href="/contact">Контакты</a></p>`,
  },
];

function esc(s) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function upsert(html, re, replacement, fallbackRe = null) {
  if (re.test(html)) return html.replace(re, replacement);
  if (fallbackRe && fallbackRe.test(html)) return html.replace(fallbackRe, replacement);
  return html;
}

function applyMeta(template, r) {
  const url = site + r.route;
  let html = template;
  html = upsert(html, /<title>[\s\S]*?<\/title>/i, `<title>${esc(r.title)}</title>`);
  html = upsert(html, /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${esc(r.description)}" />`);
  html = upsert(html, /<link\s+rel="alternate"\s+hreflang="ru"\s+href="[^"]*"\s*\/?>/i, `<link rel="alternate" hreflang="ru" href="${url}" />`);
  html = upsert(html, /<link\s+rel="alternate"\s+hreflang="kk"\s+href="[^"]*"\s*\/?>/i, `<link rel="alternate" hreflang="kk" href="${url}?lang=kk" />`);
  html = upsert(html, /<link\s+rel="alternate"\s+hreflang="ru-KZ"\s+href="[^"]*"\s*\/?>/i, `<link rel="alternate" hreflang="ru-KZ" href="${url}" />`);
  html = upsert(html, /<link\s+rel="alternate"\s+hreflang="kk-KZ"\s+href="[^"]*"\s*\/?>/i, `<link rel="alternate" hreflang="kk-KZ" href="${url}?lang=kk" />`);
  html = upsert(html, /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${esc(r.title)}" />`);
  html = upsert(html, /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${esc(r.description)}" />`);
  html = upsert(html, /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${url}" />`);
  html = upsert(html, /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${site}/og-renvio.png" />`);
  html = upsert(html, /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:image" content="${site}/og-renvio.png" />`);
  html = upsert(html, /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${esc(r.title)}" />`);
  html = upsert(html, /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${esc(r.description)}" />`);
  html = upsert(html, /<link\s+rel="alternate"\s+hreflang="x-default"\s+href="[^"]*"\s*\/?>/i, `<link rel="alternate" hreflang="x-default" href="${url}" />`);
  html = html.replace(/<script\s+data-seo-jsonld>[\s\S]*?<\/script>/gi, '');
  if (r.route === '/') {
    const schema = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Organization',
          '@id': `${site}/#organization`,
          name: 'Renvio',
          url: `${site}/`,
          description: r.description,
          areaServed: { '@type': 'Country', name: 'Казахстан' },
        },
        {
          '@type': 'WebSite',
          '@id': `${site}/#website`,
          url: `${site}/`,
          name: 'Renvio',
          publisher: { '@id': `${site}/#organization` },
          inLanguage: ['ru-KZ', 'kk-KZ'],
        },
        {
          '@type': 'WebPage',
          '@id': `${url}#webpage`,
          url,
          name: r.title,
          description: r.description,
          isPartOf: { '@id': `${site}/#website` },
          about: { '@id': `${site}/#organization` },
          inLanguage: 'ru-KZ',
        },
      ],
    };
    const json = JSON.stringify(schema).replaceAll('<', '\\u003c');
    html = html.replace(/<\/head>/i, `<script type="application/ld+json" data-seo-jsonld>${json}</script></head>`);
  }
  return html;
}

function injectPrerenderBody(html, r) {
  const block = `<div id="root"><main id="seo-prerender" style="font-family:system-ui,sans-serif;max-width:920px;margin:40px auto;padding:0 20px;line-height:1.6"><h1>${esc(r.h1)}</h1>${r.body}</main></div>`;
  if (html.includes('<div id="root"></div>')) return html.replace('<div id="root"></div>', block);
  return html.replace(/<div id="root">[\s\S]*?<\/div>/i, block);
}

if (!fs.existsSync(distIndex)) {
  console.log('prerender: dist/index.html not found, skipping');
  process.exit(0);
}
const template = fs.readFileSync(distIndex, 'utf8');
for (const r of routes) {
  const html = injectPrerenderBody(applyMeta(template, r), r);
  if (!r.file) {
    fs.writeFileSync(distIndex, html, 'utf8');
    console.log('prerendered /');
    continue;
  }
  fs.mkdirSync(path.dirname(r.file), { recursive: true });
  fs.writeFileSync(r.file, html, 'utf8');
  console.log('prerendered', r.route);
}
