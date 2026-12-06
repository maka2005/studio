import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const site = 'https://renvio.tech';
const sourceFile = path.join(root, 'public', 'sitemap.xml');
const outputFile = path.join(root, 'dist', 'sitemap.xml');

function envValue(name) {
  for (const file of ['.env.local', '.env']) {
    try {
      const line = fs
        .readFileSync(path.join(root, file), 'utf8')
        .split(/\r?\n/)
        .find((item) => item.startsWith(`${name}=`));
      if (line) return line.slice(name.length + 1).trim().replace(/^['"]|['"]$/g, '');
    } catch {
      // Read the next optional env file.
    }
  }
  return '';
}

const base = fs.readFileSync(sourceFile, 'utf8');
const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || envValue('VITE_SUPABASE_URL')).replace(/\/+$/, '');
const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || envValue('VITE_SUPABASE_ANON_KEY');

async function publishedSlugs() {
  if (!supabaseUrl || !anonKey) return [];
  const endpoint = new URL('/rest/v1/tenants', supabaseUrl);
  endpoint.searchParams.set('select', 'slug,demo:config->>demo');
  endpoint.searchParams.set('status', 'eq.live');
  const response = await fetch(endpoint, {
    headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Supabase returned HTTP ${response.status}`);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('Supabase returned an invalid tenant list');
  return [...new Set(rows
    .filter((row) => row?.demo !== true && row?.demo !== 'true' && typeof row?.slug === 'string' && /^[a-z0-9-]{2,40}$/.test(row.slug))
    .map((row) => row.slug))];
}

let slugs = [];
try {
  slugs = await publishedSlugs();
  if (!supabaseUrl || !anonKey) console.warn('sitemap: Supabase env missing; keeping marketing pages only');
} catch (error) {
  console.warn(`sitemap: tenant pages unavailable (${error.message}); keeping marketing pages only`);
}

const tenantUrls = slugs.map((slug) => `  <url><loc>${site}/s/${slug}</loc></url>`).join('\n');
const sitemap = tenantUrls ? base.replace('</urlset>', `${tenantUrls}\n</urlset>`) : base;
fs.mkdirSync(path.dirname(outputFile), { recursive: true });
fs.writeFileSync(outputFile, sitemap, 'utf8');
console.log(`sitemap: wrote marketing pages and ${slugs.length} published organization pages`);
