// Run with node scripts/check-briefs.cjs. Set CHROME_PATH to use a system browser.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { createPreview } = require('./preview.cjs');
const latest = require('../data/briefs/latest.json');
const archive = require('../data/briefs/index.json');

const rowsOf = (brief, kind) => brief.sections.filter(section => !kind || section.kind === kind)
  .flatMap(section => section.items);
const steel = rowsOf(latest, 'steel');
const industry = rowsOf(latest, 'industry');
const items = rowsOf(latest);
const dated = entry => require('../' + entry.path);
const older = archive.find(entry => entry.date < latest.date && entry.hasProjects && !dated(entry).format);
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

async function checkHome(page, lang, issue = latest) {
  await page.goto('/index.html');
  await switchTo(page, lang);
  const items = rowsOf(issue);
  const industry = rowsOf(issue, 'industry');
  const steel = rowsOf(issue, 'steel');
  const cards = page.locator('.home-daily-card');
  const links = page.locator('#home-epc-list a');
  await cards.first().waitFor();
  await links.first().waitFor();
  const topics = new Set(industry.map(item => item.topic));
  const expected = issue.format === 'industry-v1'
    ? Math.min(3, topics.size + Number(steel.length > 0)) : Math.min(3, steel.length);
  assert.equal(await cards.count(), expected);
  assert.equal(await links.count(), 3);
  assert.equal(await page.locator('#home-brief-date time').getAttribute('datetime'), issue.date);
  assert.equal(await page.locator('#home-epc-date time').getAttribute('datetime'), checkedAt);
  const preview = [];
  const leadTopic = [...topics].find(topic => topic !== 'market');
  const orderedTopics = leadTopic ? [leadTopic, ...[...topics].filter(topic => topic !== leadTopic)] : [...topics];
  for (let i = 0; i < expected; i++) {
    const card = cards.nth(i);
    const link = await card.locator('h3 a').getAttribute('href');
    const item = items.find(row => href('daily', row) === link);
    assert.ok(item, 'Preview link does not resolve to current issue ' + link);
    preview.push(item);
    const copy = localize(item, lang);
    assert.equal(await card.locator('h3').textContent(), copy.headline);
    const date = await card.locator('time').getAttribute('datetime');
    const sourceURL = await card.locator('a.brief-source').getAttribute('href');
    assert.ok(item.sources.some(source => source.date === date && source.url === sourceURL));
    if (i < orderedTopics.length) {
      assert.equal(item.topic, orderedTopics[i], 'Missing or repeated homepage topic');
      const eligible = industry.filter(row => row.topic === item.topic);
      assert.equal(date, eligible.flatMap(row => row.sources.map(source => source.date)).sort().at(-1));
      assert.equal(await card.locator('p').textContent(), copy.progress);
      if (item.topic === 'market' && copy.period && copy.metrics?.length) {
        assert.equal(await card.locator('small').textContent(), copy.period);
        assert.deepEqual(await card.locator('.home-steel-prices dt').allTextContents(), copy.metrics.map(m => m.label));
        assert.deepEqual(await card.locator('.home-steel-prices dd').allTextContents(),
          copy.metrics.map(m => m.value + (m.change ? ' (' + m.change + ')' : '')));
      }
    } else assert.equal(item, steel[issue.format === 'industry-v1' ? 0 : i]);
  }
  for (const [i, item] of news.slice(0, 3).entries()) {
    const link = links.nth(i);
    assert.equal(await link.getAttribute('href'), newsLink(item));
    assert.equal(await link.locator('time').getAttribute('datetime'), item.date);
    assert.equal(await link.locator('strong').textContent(), localize(item, lang).headline);
  }
  await checkLayout(page);
  return preview;
}

async function checkRecords(page, lang, issue = latest) {
  const rows = page.locator('#latest-brief .brief-item');
  await rows.first().waitFor();
  assert.equal(await page.locator('.brief-item a[href^="epc.html#"]').count(), 0);
  const expected = rowsOf(issue);
  const edition = page.locator('#latest-brief .industry-edition');
  if (issue.format === 'industry-v1') {
    assert.ok(await edition.isVisible());
    assert.equal(await page.locator('#edition-date:visible').getAttribute('datetime'), issue.date);
    const market = expected.filter(item => item.topic === 'market');
    assert.equal(await edition.locator('.edition-market .brief-item').count(), market.length);
    const lead = rowsOf(issue, 'industry').find(item => item.topic !== 'market') || rowsOf(issue, 'steel')[0];
    if (lead) assert.equal(await edition.locator('.edition-lead h2').textContent(), localize(lead, lang).headline);
    const featureIds = ['standards', 'coatings'].map(topic => expected.find(row =>
      row !== lead && row.topic === topic)?.signalId).filter(Boolean);
    assert.deepEqual(await edition.locator('.edition-features .brief-item').evaluateAll(els => els.map(el => el.id)), featureIds);
    assert.equal(await edition.locator('.edition-watch .brief-item').count(),
      expected.length - market.length - Number(Boolean(lead)) - featureIds.length);
    assert.ok(await edition.locator('.edition-contents a').evaluateAll(links =>
      links.every(link => document.getElementById(link.hash.slice(1)))),
      'Edition section link does not have a target');
    const upcoming = expected.filter(item => item.nextDate).sort((a, b) => a.nextDate.localeCompare(b.nextDate));
    assert.deepEqual(await edition.locator('.edition-dates time').evaluateAll(els => els.map(t => t.dateTime)),
      upcoming.map(item => item.nextDate));
    for (const item of upcoming) {
      assert.ok((await edition.locator('.edition-dates').innerText()).includes(localize(item, lang).nextLabel));
    }
  } else {
    assert.ok(await edition.isHidden());
    assert.ok(await page.locator('#edition-date').isHidden());
    assert.equal(await page.locator('.brief-date time').getAttribute('datetime'), issue.date);
  }
  const records = await rows.evaluateAll(elements => elements.map(el => ({
    id: el.id,
    text: el.innerText,
    urls: [...el.querySelectorAll('a[href]')].map(a => a.href),
    dates: [...el.querySelectorAll('time[datetime]')].map(time => time.dateTime)
  })));
  assert.equal(records.length, expected.length);
  for (const item of expected) {
    const record = records.find(row => row.id === item.signalId);
    assert.ok(record, 'Missing ' + item.signalId);
    const text = normalize(record.text);
    const copy = localize(item, lang);
    const sources = item.sources.filter(source => record.urls.includes(new URL(source.url).href));
    assert.ok(sources.length, 'Missing original source for ' + item.signalId);
    for (const field of ['headline', 'progress', 'impact', 'followUp', 'period'].filter(key => copy[key])) {
      assert.ok(text.includes(normalize(copy[field])), item.signalId + ' missing ' + field);
    }
    for (const metric of copy.metrics || []) {
      for (const value of [...metric.label.split(' · '), metric.value, metric.change].filter(Boolean)) {
        assert.ok(text.includes(normalize(value)), item.signalId + ' missing ' + value);
      }
    }
    assert.equal(record.urls.length, item.sources.length, 'Unexpected link in ' + item.signalId);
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

// A morning with few approved sources can lack projects, prices or other categories.
async function checkSingleTopic(page) {
  if (latest.format !== 'industry-v1') return;
  await page.setViewportSize({ width: 320, height: 760 });
  const fixtures = [industry.find(i => i.topic !== 'market'), industry.find(i => i.topic === 'market'), steel[0]];
  for (const item of fixtures.filter(Boolean)) {
    const section = latest.sections.find(section => section.items.includes(item));
    const issue = { ...latest, sections: [{ ...section, items: [item] }] };
    const handler = route => route.fulfill({ json: issue });
    await page.route('**/data/briefs/latest.json*', handler);
    await checkHome(page, 'en', issue);
    await page.goto('/daily.html');
    for (const lang of ['en', 'zh']) {
      await switchTo(page, lang);
      await checkRecords(page, lang, issue);
    }
    await page.unroute('**/data/briefs/latest.json*', handler);
  }
}

async function checkArchive(page, lang) {
  const editions = page.locator('.brief-editions');
  await page.locator('#browse-editions').click();
  assert.ok(await editions.evaluate(el => el.open));
  await page.locator(`[data-brief-path="${older.path}"]`).click();
  for (const language of [lang, lang === 'en' ? 'zh' : 'en']) {
    await switchTo(page, language);
    await page.waitForFunction(title => document.querySelector('.brief-hero h2')?.textContent.includes(title),
      localize(older, language).title);
    await checkRecords(page, language, dated(older));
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
  for (const item of [items.at(-1), industry[0], rowsOf(dated(older)).at(-1)].filter(Boolean)) {
    await page.goto('/' + href('daily', item));
    await checkAnchor(page, item);
    await page.goto('/' + href('epc', item));
    await checkAnchor(page, item);
    assert.equal(new URL(page.url()).pathname, '/daily.html');
  }
}

(async () => {
  assert.ok(industry.length || steel.length, 'Expected industry or steel items in the issue');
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
        const preview = await checkHome(page, lang);
        const project = news[2];
        await page.locator(`#home-epc-list a[href="${newsLink(project)}"]`).click();
        await checkAnchor(page, project);
        await checkNews(page, lang, project);
        await page.goto('/index.html');
        await switchTo(page, lang);
        const signal = preview.at(-1);
        await page.locator(`.home-daily-card a[href="${href('daily', signal)}"]`).click();
        await checkAnchor(page, signal);
        await checkRecords(page, lang);
        await checkArchive(page, lang);
      }
    }
    // Cross-language global search should open the item even from a different page.
    await page.goto('/knowledge.html');
    await switchTo(page, 'en');
    for (const first of [industry[0], steel[0]].filter(Boolean)) {
      const key = first.topic ? 'headline' : 'project';
      await page.click('#search-btn');
      await page.fill('#search-input', first.translations.zh[key]);
      const result = page.locator(`#search-results a[href="${href('daily', first)}"]`);
      assert.equal(await result.textContent(), first[key]);
      await result.click();
      await checkAnchor(page, first);
    }
    await page.click('#search-btn');
    await page.fill('#search-input', news[0].translations.zh.headline);
    await page.locator('#search-results a[href="' + newsLink(news[0]) + '"]').click();
    await checkAnchor(page, news[0]);
    await page.goto('/epc.html#commonwealth-lng');
    await page.waitForURL('**/epc-archive.html');
    await checkNewsFallback(page);
    await checkSingleTopic(page);
    await checkPermalinks(page);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log('PASS: bilingual home, EPC and brief views, original sources, anchors, search and archive.');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
