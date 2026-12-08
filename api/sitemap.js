const SITE = 'https://renvio.tech';
const escapeXml = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');

export default async function handler(_req, res) {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) {
    res.statusCode = 503;
    res.setHeader('Cache-Control', 'no-store');
    return res.end('Sitemap temporarily unavailable');
  }
  try {
    const response = await fetch(`${url}/rest/v1/rpc/public_tenant_sitemap`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Supabase HTTP ${response.status}`);
    const rows = await response.json();
    const pages = [
      ['/', 'weekly', '1.0'], ['/features', 'monthly', '0.8'], ['/pricing', 'weekly', '0.9'],
      ['/contact', 'monthly', '0.7'], ['/privacy', 'yearly', '0.3'], ['/offer', 'yearly', '0.3'],
    ].map(([path, changefreq, priority]) => `  <url><loc>${SITE}${path}</loc><changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`);
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row?.demo === true || row?.demo === 'true' || typeof row?.slug !== 'string' || !/^[a-z0-9-]{2,40}$/.test(row.slug)) continue;
      pages.push(`  <url><loc>${SITE}/s/${escapeXml(row.slug)}</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>`);
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.join('\n')}\n</urlset>`);
  } catch {
    res.statusCode = 503;
    res.setHeader('Cache-Control', 'no-store');
    return res.end('Sitemap temporarily unavailable');
  }
}
