// Local browser regression checks. Block external tiles so the map's list is always testable.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { createPreview } = require('./preview.cjs');
const locations = require('../data/map-locations.json');
const latest = require('../data/briefs/latest.json');
const archive = require('../data/briefs/index.json');
const issue = require('../data/briefs/2026-12-16.json');
const signals = require('../data/intelligence/daily-signal-log.json').signals;
const projects = require('../data/intelligence/projects-index.json').projects;
const pagePath = '/hot-projects-map.html';
const projectId = 'karowe-underground';
const row = id => '.map-update[data-project-id="' + id + '"]';
const pin = id => '#map [data-project-id="' + id + '"]';

// First check the real structured archive with the same filtered index the public site sees.
// Industry items have permanent URLs but must never become map records.
async function checkPublished(page, fixtures) {
  const indexed = archive.filter(entry => entry.hasProjects);
  const known = new Set(indexed.map(entry => entry.date));
  const published = signals.filter(s => known.has(s.briefDate));
  const projectSignals = new Set(published.map(s => s.signalId));
  const rows = projects.filter(project => project.signals.some(id => projectSignals.has(id)));
  fixtures['daily-signal-log'] = { signals: published };
  fixtures['projects-index'] = { projects: rows };
  const stories = latest.sections.filter(s => s.kind === 'industry').flatMap(s => s.items);
  const mapped = latest.sections.filter(s => s.kind !== 'industry').flatMap(s => s.items);
  for (const item of stories) assert.ok(!projectSignals.has(item.signalId));
  for (const item of mapped) assert.ok(projectSignals.has(item.signalId));
  await page.setViewportSize({ width: 390, height: 790 });
  await page.goto(pagePath + '?published#updates');
  await page.locator('.map-update').first().waitFor();
  const ids = await page.locator('.map-update').evaluateAll(els => els.map(el => el.dataset.projectId));
  assert.deepEqual(ids.sort(), rows.map(p => p.projectId).sort());
  for (const item of stories) assert.equal(await page.locator('a[href="daily.html#' + item.signalId + '"]').count(), 0);
  assert.deepEqual(await page.evaluate(issue => projectBriefs.records(issue).map(entry => entry.item.signalId), latest),
    mapped.map(item => item.signalId));
  await checkLayout(page);
}

async function checkLayout(page) {
  const sizes = await page.evaluate(() => {
    const tabs = document.querySelector('.sub-nav-inner');
    return [document.documentElement.scrollWidth - innerWidth, tabs.scrollWidth - tabs.clientWidth];
  });
  assert.ok(sizes.every(size => size <= 1), 'Unexpected horizontal overflow ' + sizes);
}

async function checkViews(page) {
  const latest = issue.sections.flatMap(section => section.items);
  for (const width of [320, 390, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 600 ? 740 : 870 });
    await page.goto(pagePath + '#updates');
    await page.locator(row(projectId)).waitFor();
    for (const lang of ['en', 'zh']) {
      await page.evaluate(l => setLanguage(l), lang);
      await checkLayout(page);
      assert.equal(await page.locator('.map-update').count(), latest.length);
      for (const item of latest) {
        const id = item.entityRefs.projects[0];
        const card = page.locator(row(id));
        const copy = { ...item, ...item.translations[lang] };
        assert.equal(await card.locator('h4').textContent(), copy.project);
        assert.ok((await card.innerText()).includes(copy.stage));
        assert.equal(await card.locator('a[href="daily.html#' + item.signalId + '"]').count(), 1);
        assert.equal(await card.locator('a[href="epc.html#' + item.signalId + '"]').count(), 0);
        assert.deepEqual(await card.locator('.update-sources > a').evaluateAll(links => links.map(a => [a.href, a.querySelector('time').dateTime])),
          item.sources.map(source => [new URL(source.url).href, source.date]));
        const point = locations[id];
        assert.equal(await card.locator('[href^="#project-"]').count(), point ? 1 : 0);
        if (point) {
          const precision = card.locator('small a');
          assert.equal(await precision.getAttribute('href'), point.url);
          assert.ok((await precision.innerText()).includes(lang === 'zh' ? point.precisionZh : point.precision));
        }
      }
    }
    await page.locator(row('gennaker-offshore-wind') + ' [href^="#project-"]').click();
    await page.locator(pin('gennaker-offshore-wind')).waitFor();
    await checkLayout(page);
    assert.equal(await page.locator('#map [data-project-id]').count(), latest.filter(item => locations[item.entityRefs.projects[0]]).length);
    assert.ok(await page.locator(pin('gennaker-offshore-wind')).evaluate(el => {
      const area = document.getElementById('map').getBoundingClientRect();
      return Math.abs(el.getBoundingClientRect().top - area.top) < 22;
    }), 'Selected project should be visible at the top of the list');
    await page.click('[data-type="mining"] button');
    await page.click('[data-map-apply]');
    assert.equal(await page.locator(pin(projectId)).count(), 0);
    await page.click('#map-update-count');
    await page.locator(row(projectId) + ' [href^="#project-"]').click();
    await page.locator(pin(projectId)).waitFor();
    await page.click('[data-map-reset]');
    await page.click('[data-section="historical"]');
    await page.locator('#historical-grid .project-card').first().waitFor();
  }
}

async function checkAnnouncements(page, fixtures) {
  const later = { name: 'Lucara', projectId, title: 'Project announcement', url: 'https://example.org/karowe', date: '2026-12-17' };
  fixtures.announcements = { items: [
    later, later, { ...later, date: '2026-12-16', url: 'https://example.org/old' },
    { ...later, projectId: undefined, url: 'https://example.org/unlinked' },
    { ...later, url: 'javascript:void(0)' },
    { ...later, projectId: 'argentina-lng-ngl', name: 'McDermott', url: 'https://example.org/pending' }
  ] };
  await page.goto(pagePath + '?followups#updates');
  const card = page.locator(row(projectId));
  const links = card.locator('.update-followups a');
  await links.first().waitFor();
  assert.equal(await links.count(), 1);
  assert.equal(await links.getAttribute('href'), later.url);
  assert.equal(await links.locator('time').getAttribute('datetime'), later.date);
  assert.equal(await card.locator('.update-followups strong').innerText(), '后续公告');
  await page.evaluate(() => setLanguage('en'));
  assert.equal(await card.locator('.update-followups strong').innerText(), 'Later announcements');
  assert.equal(await card.locator('.update-stage').innerText(), issue.sections[0].items[0].stage);
  assert.equal(await page.locator(row('argentina-lng-ngl') + ' .update-followups a').count(), 1);
  assert.equal(await page.locator(pin('argentina-lng-ngl')).count(), 0);
}

async function simulateUpdate(page, fixtures) {
  const item = structuredClone(issue.sections[0].items[0]);
  const signal = structuredClone(signals.find(s => s.signalId === item.signalId));
  const date = '2099-01-02';
  signal.signalId = item.signalId = date + '-karowe';
  signal.briefDate = date;
  signal.sources = item.sources = [{ name: 'Test', url: 'https://example.org/report', date }];
  item.project = '<b>New name</b>';
  const project = fixtures['projects-index'].projects.find(value => value.projectId === projectId);
  project.signals.unshift(item.signalId);
  fixtures['daily-signal-log'].signals.unshift(signal);
  fixtures[date] = { date, sections: [{ items: [item] }] };
  await page.goto(pagePath + '?new#updates');
  await page.evaluate(() => setLanguage('en'));
  const card = page.locator(row(projectId));
  await card.waitFor();
  assert.equal(await card.count(), 1);
  assert.equal(await card.locator('.update-followups').count(), 0);
  assert.equal(await card.locator('h4').textContent(), item.project);
  assert.equal(await card.locator('b').count(), 0);
  assert.equal(await page.locator(pin(projectId)).count(), 1);
  assert.equal(await card.locator('time').textContent(), date);
  item.stage = 'Completed';
  await page.goto(pagePath + '?closed#historical');
  await page.locator('#historical-grid [data-project-id="' + projectId + '"]').waitFor();
  assert.equal(await page.locator(pin(projectId)).count(), 0);

  item.stage = 'Construction';
  fixtures['map-locations'][projectId].lat = 132;
  await page.goto(pagePath + '?invalid#updates');
  await card.waitFor();
  assert.equal(await card.locator('[href^="#project-"]').count(), 0);
  assert.equal(await page.locator(pin(projectId)).count(), 0);
  fixtures['projects-index'] = null;
  await page.goto(pagePath + '?offline');
  await page.waitForFunction(() => document.querySelector('#map-update-count').textContent.includes('unavailable'));
  assert.ok(await page.locator('#map .popup-content').count() > 0);
}

(async () => {
  const server = createPreview();
  let browser;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const baseURL = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage({ baseURL, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(5000);
    const known = signals.filter(s => s.briefDate === issue.date);
    const ids = new Set(known.map(s => s.signalId));
    // Pin the sample release so later production issues do not change these scenarios.
    const fixtures = { announcements: null };
    const fixed = {
      announcements: null,
      'projects-index': { projects: projects.filter(p => p.signals.some(id => ids.has(id))) },
      'daily-signal-log': { signals: known },
      [issue.date]: issue,
      'map-locations': structuredClone(locations)
    };
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      const file = url.pathname.split('/').at(-1).replace(/\.json$/, '');
      if (!Object.hasOwn(fixtures, file)) return route.continue();
      return fixtures[file] ? route.fulfill({ json: fixtures[file] }) : route.abort();
    });
    await checkPublished(page, fixtures);
    Object.assign(fixtures, fixed);
    await checkViews(page);
    await checkAnnouncements(page, fixtures);
    await simulateUpdate(page, fixtures);
    assert.deepEqual(errors, []);
    console.log('PASS: bilingual map and project feed at four widths, dates, links, later announcements, pending locations, filters, updates, archive and offline fallback.');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
