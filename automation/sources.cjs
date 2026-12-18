'use strict';
const execFile = require('node:util').promisify(require('node:child_process').execFile);

const defaults = [
  { name: 'Fluor', url: 'https://newsroom.fluor.com/rss/pressrelease.aspx' },
  { name: 'McDermott', url: 'https://www.mcdermott.com/news-insights/press-releases', prefix: '/press-release-detail/' },
  { name: 'Aker Solutions', url: 'https://www.akersolutions.com/news/news-archive/', prefix: '/news/news-archive/' },
  { name: 'JGC', url: 'https://www.jgc.com/en/news/', prefix: '/en/news/' },
  { name: 'Saipem', url: 'https://www.saipem.com/en/media/press-releases', prefix: '/en/media/press-releases/' },
  { name: 'Seaway7', url: 'https://www.seaway7.com/feed/' }
];

function text(html = '') {
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’' };
  return html.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<(script|style|svg|nav|footer|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (raw, name) => {
      if (!name.startsWith('#')) return Object.hasOwn(entities, name) ? entities[name] : raw;
      const n = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ';
    }).replace(/\s+/g, ' ').trim();
}

function sourceUrl(value, base) {
  const url = new URL(value, base);
  if (url.protocol !== 'https:' || url.username || url.password || (base && url.origin !== new URL(base).origin)) {
    throw Error('HTTPS links must stay on the configured origin');
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|gclid|fbclid)/i.test(key)) url.searchParams.delete(key);
  return url.href;
}

async function request(url, options = {}, time = 18000) {
  // Use the host's IPv4 HTTPS client for news indexes with unreliable
  // connectivity through Node on the Singapore instance. Never pass model credentials.
  if (process.platform === 'linux' && !Object.keys(options).length &&
      defaults.some(s => ['Aker Solutions', 'McDermott', 'Seaway7'].includes(s.name) && url === s.url)) {
    const { stdout } = await execFile('/usr/bin/curl', ['-q', '-4', '--proto', '=https',
      '--connect-timeout','8','--max-time','22','--retry','1','--retry-delay','3','--retry-all-errors',
      '--max-filesize', '3000000', '-fsS', '--', url],
    { timeout: 50000, maxBuffer: 3000000, encoding: 'utf8' });
    return stdout;
  }
  const res = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(time) });
  if (!res.ok || !res.body) throw Error('HTTP ' + res.status);
  let size = 0;
  const chunks = [];
  for await (const chunk of res.body) {
    if ((size += chunk.length) > 3000000) throw Error('Response exceeds 3 MB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Keep the calendar day printed by the publisher, including in RSS timestamps.
const calendar = /\b(?:20\d\d-\d\d-\d\d|\d{1,2}\/\d{1,2}\/20\d\d|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+20\d\d|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+20\d\d)(?=\b|T\d)/i;
function dateOf(input = '') {
  const part = input.match(calendar)?.[0];
  if (!part) return '';
  let [year, month, day] = part.split('-').map(Number);
  if (part.includes('/')) [month, day, year] = part.split('/').map(Number);
  if (/[a-z]/i.test(part)) {
    const words = part.match(/[a-z]+|\d+/gi);
    const first = /^\d/.test(words[0]);
    month = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(words[first ? 1 : 0].slice(0,3).toLowerCase()) + 1;
    day = Number(words[first ? 0 : 1]);
    year = Number(words[2]);
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return '';
  return d.toISOString().slice(0, 10);
}

function parseIndex(source, html) {
  const rows = [];
  const add = (href, title, date) => {
    if (!href || !title || !date || title.length > 500 || /^(?:read|read more|details|learn more)$/i.test(title)) return;
    let url;
    try { url = sourceUrl(text(href), source.url); } catch { return; }
    if (source.prefix && !new URL(url).pathname.startsWith(source.prefix)) return;
    rows.push({ name: source.name, url, title, date });
  };
  if (source.prefix) {
    for (const [, href, body] of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const visible = text(body);
      const title = text(body.match(/<h[1-5]\b[^>]*>([\s\S]*?)<\/h[1-5]>/i)?.[1]) ||
        visible.replace(calendar, '').trim().replace(/^(Stock exchange release|Press release|News story|Feature article)\s*/i, '');
      add(href, title, dateOf(visible) || dateOf(body.match(/datetime=["']([^"']+)/i)?.[1]) || dateOf(href));
    }
  } else {
    for (const [, , xml] of html.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
      const tag = key => text(xml.match(new RegExp('<' + key + '\\b[^>]*>([\\s\\S]*?)</' + key + '>', 'i'))?.[1]);
      const link = [...xml.matchAll(/<link\b[^>]*>/gi)].find(([v]) => !/\brel=["'](?!alternate)/i.test(v));
      const href = link?.[0].match(/href=["']([^"']+)/i)?.[1] || tag('link');
      add(href, tag('title'), dateOf(tag('pubDate') || tag('published') || tag('dc:date')));
    }
  }
  return rows;
}

function article(html, row) {
  const body = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ||
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] || html;
  const visible = text(body);
  const start = visible.toLowerCase().indexOf(row.title.toLowerCase());
  const excerpt = visible.slice(Math.max(0, start), Math.max(0, start) + 5500);
  const published = html.match(/<meta\b[^>]*(?:article:published_time|datePublished)[^>]*>/i)?.[0];
  const date = dateOf(published) || dateOf(excerpt.slice(0, 600));
  if (date !== row.date || excerpt.length < 180) throw Error('Article date or text unavailable');
  return excerpt;
}

module.exports = { defaults, sourceUrl, request, parseIndex, article, dateOf };
