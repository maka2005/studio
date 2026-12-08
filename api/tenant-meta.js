const SITE = 'https://renvio.tech';
const esc = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const absImage = (slug, image) => {
  if (typeof image !== 'string' || !image.trim()) return `${SITE}/og-renvio.png`;
  if (/^https:\/\//i.test(image)) return image;
  const path = image.startsWith('/') ? image : `/tenants/${slug}/${image}`;
  return `${SITE}${path}`;
};

export default async function handler(req, res) {
  const slug = Array.isArray(req.query.slug) ? req.query.slug[0] : req.query.slug;
  if (typeof slug !== 'string' || !/^[a-z0-9-]{2,40}$/.test(slug)) {
    res.statusCode = 404;
    return res.end('Not found');
  }
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) {
    res.statusCode = 503;
    return res.end('Preview temporarily unavailable');
  }
  try {
    const response = await fetch(`${url}/rest/v1/rpc/public_tenant_meta_config`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_slug: slug }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Supabase HTTP ${response.status}`);
    const business = await response.json();
    if (!business || business.demo === true) {
      res.statusCode = 404;
      return res.end('Not found');
    }
    const kind = ({ autoservice: 'автосервис', detailing: 'детейлинг-студия', carwash: 'автомойка', tires: 'шиномонтаж', barbershop: 'барбершоп', beauty: 'салон красоты' })[business.business_type] || 'сервис';
    const title = business.seo?.title?.trim() || `${business.name} — ${kind} · запись онлайн`;
    const description = business.seo?.description?.trim() || business.description?.trim() || `${business.name}: услуги, контакты и онлайн-запись.`;
    const canonical = `${SITE}/s/${slug}`;
    const hero = business.images?.hero;
    const image = absImage(slug, business.seo?.social_image || (hero && hero !== '/servio-default.svg' ? hero : '/og-renvio.png'));
    const schemaType = ({ autoservice: 'AutoRepair', detailing: 'AutoRepair', carwash: 'CarWash', tires: 'AutoRepair', barbershop: 'BarberShop', beauty: 'BeautySalon' })[business.business_type] || 'LocalBusiness';
    const localBusiness = {
      '@type': schemaType,
      '@id': `${canonical}#business`,
      name: business.name,
      url: canonical,
      description,
      image,
      telephone: business.phone || undefined,
      address: business.address ? { '@type': 'PostalAddress', streetAddress: business.address, addressCountry: 'KZ' } : undefined,
    };
    const schema = {
      '@context': 'https://schema.org',
      '@graph': [
        localBusiness,
        { '@type': 'WebPage', '@id': `${canonical}#webpage`, url: canonical, name: title, description, about: { '@id': `${canonical}#business` }, isPartOf: { '@id': `${SITE}/#website` }, inLanguage: 'ru-KZ' },
        { '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Главная Renvio', item: SITE },
          { '@type': 'ListItem', position: 2, name: business.name, item: canonical },
        ] },
      ],
    };
    const jsonLd = JSON.stringify(schema).replaceAll('<', '\\u003c');
    const services = Array.isArray(business.services) ? business.services.slice(0, 12) : [];
    const servicesHtml = services.length ? `<h2>Услуги</h2><ul>${services.map((service) => `<li>${esc(service.name)}${Number.isFinite(Number(service.price)) ? ` — ${esc(Number(service.price).toLocaleString('ru-RU'))} ₸` : ''}</li>`).join('')}</ul>` : '';
    const addressHtml = business.address ? `<p>${esc(business.address)}</p>` : '';
    const phoneHtml = business.phone ? `<p><a href="tel:${esc(String(business.phone).replace(/[^+\d]/g, ''))}">${esc(business.phone)}</a></p>` : '';
    const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(description)}"><meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="${canonical}"><meta property="og:type" content="website"><meta property="og:site_name" content="${esc(business.name)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${canonical}"><meta property="og:image" content="${esc(image)}"><meta property="og:image:alt" content="${esc(business.name)} — ${kind}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(description)}"><meta name="twitter:image" content="${esc(image)}"><script type="application/ld+json" data-seo-jsonld>${jsonLd}</script></head><body><main><h1>${esc(business.name)}</h1><p>${esc(description)}</p>${addressHtml}${phoneHtml}${servicesHtml}<a href="${canonical}">Открыть сайт и записаться</a></main></body></html>`;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return res.end(html);
  } catch {
    res.statusCode = 503;
    res.setHeader('Cache-Control', 'no-store');
    return res.end('Preview temporarily unavailable');
  }
}
