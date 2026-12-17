// Run with node scripts/check-briefs.cjs. Set CHROME_PATH to use a system browser.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { createPreview } = require('./preview.cjs');
const latest = require('../data/briefs/latest.json');
const archive = require('../data/briefs/index.json');

const preview = kind => latest.sections.filter(section => section.kind === kind)
  .flatMap(section => section.items).slice(0, 3);
const steel = preview('steel');
// Synthetic news only lives in the intercepted response. No public files are generated.
const checkedAt = '2026-04-13T09:05:00+08:00';
const news = ['award', 'strategy', 'partnership', 'capacity', 'operations', 'results'].map((category, i) => ({
  id: 'test-' + i, date: '2026-04-0' + (7 - i), category,
  company: i % 2 ? 'Example Contractor' : 'Example Engineering and Construction Group',
  headline: 'Company update ' + i, summary: 'English announcement summary item-' + i,
  translations: { zh: { headline: '企业动态 ' + i, summary: '双语动态内容' + i } },
  url: 'https://example.org/updates/' + i
}));
const newsLink = item => 'epc.html#news-' + item.id;
const items = latest.sections.flatMap(section => section.items);
const older = archive.find(entry => entry.date < latest.date);
const widths = [320, 390, 1024, 1440];
const localize = (item, lang) => ({ ...item, ...item.translations?.[lang] });
const normalize = text => text.replace(/\s+/g, ' ').trim().toLowerCase();
const href = (page, item) => page + '.html#' + encodeURIComponent(item.signalId);

async function switchTo(page, lang) {
  const html = page.locator('html');
  const expected = lang === 'zh' ? 'zh-CN' : 'en';
  if (await html.getAttribute('lang') !== expected) await page.locator('#lang-toggle').click();
  assert.equal(await html.getAttribute('lang'), expected);
}

async function checkLayout(page) {
  const overflow = await page.evaluate(() => {
    const rows = document.querySelectorAll('.home-daily-card, #home-epc-list a, .brief-item, .epc-record');
    return document.documentElement.scrollWidth > innerWidth + 1 || [...rows].some(row => {
      const bounds = row.getBoundingClientRect();
      return bounds.left < -1 || bounds.right > innerWidth + 1;
    });
  });
  assert.ok(!overflow, 'Horizontal overflow on ' + page.url());
}

// Wait for both the asynchronous feed and the anchor scroll, including the fixed header.
async function checkAnchor(page, item) {
  await page.waitForFunction(id => {
    const target = document.getElementById(id);
    if (!target || location.hash !== '#' + encodeURIComponent(id)) return false;
    const { top, height } = target.getBoundingClientRect();
    const header = document.querySelector('nav').getBoundingClientRect();
    return height > 0 && top >= header.bottom - 2 && top < innerHeight;
  }, item.signalId || 'news-' + item.id);
}

async function checkHome(page, lang) {
  await page.goto('/index.html');
  await switchTo(page, lang);
  const cards = page.locator('.home-daily-card');
  const links = page.locator('#home-epc-list a');
  await cards.first().waitFor();
  await links.first().waitFor();
  assert.equal(await cards.count(), steel.length);
  assert.equal(await links.count(), 3);
  assert.equal(await page.locator('#home-brief-date time').getAttribute('datetime'), latest.date);
  assert.equal(await page.locator('#home-epc-date time').getAttribute('datetime'), checkedAt);
  for (const item of steel) {
    const card = cards.filter({ has: page.locator(`a[href="${href('daily', item)}"]`) });
    assert.equal(await card.count(), 1, item.signalId);
    assert.ok(normalize(await card.innerText()).includes(normalize(localize(item, lang).headline)), item.signalId);
    assert.equal(await card.locator('time').getAttribute('datetime'), item.sources[0].date);
  }
  for (const [i, item] of news.slice(0, 3).entries()) {
    const link = links.nth(i);
    assert.equal(await link.getAttribute('href'), newsLink(item));
    assert.equal(await link.locator('time').getAttribute('datetime'), item.date);
    assert.equal(await link.locator('strong').textContent(), localize(item, lang).headline);
  }
  await checkLayout(page);
}

async function checkRecords(page, lang) {
  const rows = page.locator('.brief-item');
  assert.equal(await page.locator('.brief-item a[href^="epc.html#"]').count(), 0);
  await rows.first().waitFor();
  const records = await rows.evaluateAll(elements => elements.map(el => ({
    id: el.id,
    text: el.innerText,
    urls: [...el.querySelectorAll('a[href]')].map(a => a.href),
    dates: [...el.querySelectorAll('time[datetime]')].map(time => time.dateTime)
  })));
  assert.equal(records.length, items.length);
  for (const item of items) {
    const record = records.find(row => row.id === item.signalId);
    assert.ok(record, 'Missing ' + item.signalId);
    const text = normalize(record.text);
    const copy = localize(item, lang);
    const sources = item.sources.filter(source => record.urls.includes(new URL(source.url).href));
    assert.ok(sources.length, 'Missing original source for ' + item.signalId);
    for (const field of ['headline', 'progress', 'impact', 'followUp']) {
      assert.ok(text.includes(normalize(copy[field])), item.signalId + ' missing ' + field);
    }
    assert.equal(sources.length, item.sources.length, 'Missing source for ' + item.signalId);
    for (const { date } of sources) {
      const formatted = new Date(date + 'T00:00:00').toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en', {
        year: 'numeric', month: 'short', day: 'numeric'
      });
      assert.ok(record.dates.includes(date) || text.includes(date) || text.includes(normalize(formatted)),
        item.signalId + ' missing source date ' + date);
    }
  }
  await checkLayout(page);
}

async function checkArchive(page, lang) {
  const editions = page.locator('.brief-editions');
  if (!await editions.evaluate(el => el.open)) await editions.locator('summary').click();
  await page.locator(`[data-brief-path="${older.path}"]`).click();
  for (const language of [lang, lang === 'en' ? 'zh' : 'en']) {
    await switchTo(page, language);
    await page.waitForFunction(title => document.querySelector('.brief-hero h2')?.textContent.includes(title),
      localize(older, language).title);
    await page.locator('.brief-item').first().waitFor();
  }
}

async function checkNews(page, lang, item) {
  const rows = page.locator('#epc-feed .epc-record');
  assert.equal(await rows.count(), news.length);
  assert.equal(await page.locator('#public-announcements, #epc-history, .brief-item, #epc-feed a[href^="daily.html"]').count(), 0);
  assert.equal(await page.locator('#epc-checked time').getAttribute('datetime'), checkedAt);
  assert.ok(await page.locator('main a[href="epc-archive.html"]').isVisible());
  for (const [i, record] of news.entries()) {
    const row = rows.nth(i);
    const copy = localize(record, lang);
    assert.equal(await row.getAttribute('id'), 'news-' + record.id);
    assert.equal(await row.locator('h2').textContent(), copy.headline);
    assert.equal(await row.locator('p').textContent(), copy.summary);
    assert.equal(await row.locator('time').getAttribute('datetime'), record.date);
    assert.equal(await row.locator('a').getAttribute('href'), record.url);
    assert.ok((await row.innerText()).includes(record.company));
  }
  await checkLayout(page);
  const search = page.locator('#epc-search');
  const company = page.locator('#epc-company');
  await company.selectOption(item.company);
  assert.equal(await rows.count(), news.filter(record => record.company === item.company).length);
  const query = localize(item, lang === 'en' ? 'zh' : 'en').summary;
  await search.fill(query);
  await switchTo(page, lang === 'en' ? 'zh' : 'en');
  assert.equal(await company.inputValue(), item.company);
  assert.equal(await search.inputValue(), query);
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.first().getAttribute('id'), 'news-' + item.id);
  await checkLayout(page);
  await search.fill('no-such-contractor-xyz');
  assert.equal(await rows.count(), 0);
  assert.ok(await page.locator('#epc-feed .library-notice').isVisible());
  await page.locator('#epc-clear').click();
  assert.equal(await search.inputValue(), '');
  assert.equal(await company.inputValue(), '');
  assert.equal(await rows.count(), news.length);
}

async function checkNewsFallback(page) {
  for (const offline of [false, true]) {
    const handler = route => offline ? route.abort() : route.fulfill({ json: { checkedAt, items: [] } });
    await page.route('**/data/epc-news.json', handler);
    for (const view of ['epc', 'index']) {
      await page.goto('/' + view + '.html');
      const feed = page.locator(view === 'epc' ? '#epc-feed' : '#home-epc-list');
      await feed.getByText(offline ? /unavailable/i : /no contractor announcements/i).waitFor();
      assert.equal(await feed.locator('a').count(), 0);
      if (view === 'index') await page.locator('.home-daily-card').first().waitFor();
      else assert.ok(await page.locator('.epc-toolbar').isHidden());
    }
    await page.unroute('**/data/epc-news.json', handler);
  }
}

// Simulate the next release in this tab only, without writing a new issue to disk.
async function checkPermalinks(page) {
  const next = JSON.parse(JSON.stringify(latest));
  next.date = '2099-12-31';
  for (const section of next.sections) {
    for (const item of section.items) item.signalId = next.date + item.signalId.slice(10);
  }
  const entry = { ...archive[0], date: next.date, path: 'data/briefs/' + next.date + '.json' };
  await page.route('**/data/briefs/*.json*', route => {
    const file = new URL(route.request().url()).pathname.split('/').at(-1);
    if (file === 'index.json') return route.fulfill({ json: [entry, ...archive] });
    if (file === 'latest.json' || file === next.date + '.json') return route.fulfill({ json: next });
    return route.continue();
  });
  const item = items.at(-1);
  await page.goto('/' + href('daily', item));
  await checkAnchor(page, item);
  await page.goto('/' + href('epc', item));
  await checkAnchor(page, item);
  assert.equal(new URL(page.url()).pathname, '/daily.html');
}

(async () => {
  assert.ok(steel.length, 'Expected a steel section in the homepage issue');
  assert.deepEqual(require('../data/briefs/' + latest.date + '.json'), latest);
  assert.equal(new Set(items.map(item => item.signalId)).size, items.length);
  assert.ok(older, 'The archive must contain an earlier issue');
  const server = createPreview();
  let browser;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const baseURL = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage({ baseURL, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    const unexpected = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname === '/data/epc-news.json') {
        const unsafe = { ...news[0], id: 'unsafe', url: 'javascript:void(0)' };
        return route.fulfill({ json: { checkedAt, items: [unsafe, ...news.slice().reverse()] } });
      }
      if (url.pathname.startsWith('/data/') && new URL(page.url()).pathname === '/epc.html' &&
          !new URL(page.url()).hash.startsWith('#20')) unexpected.push(url.pathname);
      return route.continue();
    });
    page.on('pageerror', error => errors.push(error.message));
    for (const width of widths) {
      await page.setViewportSize({ width, height: width < 600 ? 760 : 900 });
      for (const lang of ['en', 'zh']) {
        console.log('Checking', latest.date, width, lang);
        await checkHome(page, lang);
        const project = news[2];
        await page.locator(`#home-epc-list a[href="${newsLink(project)}"]`).click();
        await checkAnchor(page, project);
        await checkNews(page, lang, project);
        await page.goto('/index.html');
        await switchTo(page, lang);
        const signal = steel.at(-1);
        await page.locator(`.home-daily-card a[href="${href('daily', signal)}"]`).click();
        await checkAnchor(page, signal);
        await checkRecords(page, lang);
        await checkArchive(page, lang);
      }
    }
    // Cross-language global search should open the item even from a different page.
    await page.goto('/knowledge.html');
    await switchTo(page, 'en');
    const first = steel[0];
    await page.click('#search-btn');
    await page.fill('#search-input', first.translations.zh.project);
    const result = page.locator(`#search-results a[href="${href('daily', first)}"]`);
    assert.equal(await result.textContent(), first.project);
    await result.click();
    await checkAnchor(page, first);
    await page.click('#search-btn');
    await page.fill('#search-input', news[0].translations.zh.headline);
    await page.locator('#search-results a[href="' + newsLink(news[0]) + '"]').click();
    await checkAnchor(page, news[0]);
    await page.goto('/epc.html#commonwealth-lng');
    await page.waitForURL('**/epc-archive.html');
    await checkNewsFallback(page);
    await checkPermalinks(page);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log('PASS: bilingual home, EPC and brief views, original sources, anchors, search and archive.');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
