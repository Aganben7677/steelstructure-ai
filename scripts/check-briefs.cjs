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
const epc = preview('epc');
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
  }, item.signalId);
}

async function checkHome(page, lang) {
  await page.goto('/index.html');
  await switchTo(page, lang);
  const cards = page.locator('.home-daily-card');
  const links = page.locator('#home-epc-list a');
  await cards.first().waitFor();
  await links.first().waitFor();
  assert.equal(await cards.count(), steel.length);
  assert.equal(await links.count(), epc.length);
  for (const selector of ['#home-brief-date', '#home-epc-date']) {
    assert.equal(await page.locator(selector + ' time').getAttribute('datetime'), latest.date);
  }
  for (const item of steel) {
    const card = cards.filter({ has: page.locator(`a[href="${href('daily', item)}"]`) });
    assert.equal(await card.count(), 1, item.signalId);
    assert.ok(normalize(await card.innerText()).includes(normalize(localize(item, lang).headline)), item.signalId);
    assert.equal(await card.locator('time').getAttribute('datetime'), item.sources[0].date);
  }
  for (const item of epc) {
    assert.ok(await page.locator(`#home-epc-list a[href="${href('epc', item)}"]`).isVisible(), item.signalId);
  }
  await checkLayout(page);
}

async function checkRecords(page, lang, daily) {
  const rows = page.locator(daily ? '.brief-item' : '#epc-feed .epc-record');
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
    if (daily) {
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
    } else {
      assert.ok(record.urls.includes(new URL(href('daily', item), page.url()).href), item.signalId + ' missing details link');
      assert.ok([copy.stage, copy.headline, copy.progress, copy.impact].some(value => value && text.includes(normalize(value))),
        item.signalId + ' missing localized content');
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

async function checkSearch(page, lang, item) {
  const search = page.locator('#epc-search');
  const query = localize(item, lang === 'en' ? 'zh' : 'en').project;
  await search.fill(query);
  await page.waitForFunction(({ id, total }) => {
    const visible = [...document.querySelectorAll('#epc-feed .epc-record')].filter(el => el.getClientRects().length);
    return visible.length < total && visible.some(el => el.id === id);
  }, { id: item.signalId, total: items.length });
  await switchTo(page, lang === 'en' ? 'zh' : 'en');
  assert.equal(await search.inputValue(), query);
  const visible = page.locator('#epc-feed .epc-record:visible');
  assert.ok(await visible.count() < items.length);
  assert.ok(await page.locator(`#epc-feed [id="${item.signalId}"]`).isVisible());
  await search.fill('no-such-project-xyz');
  assert.equal(await visible.count(), 0);
  assert.ok(await page.locator('#epc-feed .library-notice').isVisible());
  await page.locator('#epc-clear').click();
  assert.equal(await search.inputValue(), '');
  await visible.nth(items.length - 1).waitFor();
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
  const picker = page.locator('#epc-issue');
  assert.equal(await picker.inputValue(), latest.date);
  await picker.selectOption(next.date);
  await page.locator(`.epc-record[id^="${next.date}-"]`).first().waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await page.goto('/' + href('epc', item));
  await checkAnchor(page, item);
  assert.equal(await picker.inputValue(), latest.date);
}

(async () => {
  assert.ok(steel.length && epc.length, 'Expected steel and EPC sections in the homepage issue');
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
    const page = await browser.newPage({ baseURL, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const width of widths) {
      await page.setViewportSize({ width, height: width < 600 ? 760 : 900 });
      for (const lang of ['en', 'zh']) {
        console.log('Checking', latest.date, width, lang);
        await checkHome(page, lang);
        const project = epc.at(-1);
        await page.locator(`#home-epc-list a[href="${href('epc', project)}"]`).click();
        await checkAnchor(page, project);
        await checkRecords(page, lang, false);
        await checkSearch(page, lang, project);
        await page.goto('/index.html');
        await switchTo(page, lang);
        const signal = steel.at(-1);
        await page.locator(`.home-daily-card a[href="${href('daily', signal)}"]`).click();
        await checkAnchor(page, signal);
        await checkRecords(page, lang, true);
        await checkArchive(page, lang);
      }
    }
    // Cross-language global search should open the item even from a different page.
    await page.goto('/knowledge.html');
    await switchTo(page, 'en');
    const first = steel[0];
    await page.click('#search-btn');
    await page.fill('#search-input', first.translations.zh.project);
    const result = page.locator(`#search-results a[href="${href('epc', first)}"]`);
    assert.equal(await result.textContent(), first.project);
    await result.click();
    await checkAnchor(page, first);
    await page.locator(`[id="${first.signalId}"] a[href="${href('daily', first)}"]`).click();
    await checkAnchor(page, first);
    await page.locator(`[id="${first.signalId}"] a[href="${href('epc', first)}"]`).click();
    await checkAnchor(page, first);
    await page.goto('/epc.html#commonwealth-lng');
    await checkAnchor(page, { signalId: 'commonwealth-lng' });
    await checkPermalinks(page);
    assert.deepEqual(errors, []);
    console.log('PASS: bilingual home, EPC and brief views, original sources, anchors, search and archive.');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
