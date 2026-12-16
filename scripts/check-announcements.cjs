// No server or network needed. Set CHROME_PATH to use a system browser.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const latest = require('../data/briefs/latest.json');
const anchor = latest.sections[0].items[0].signalId;
const item = {
  title: 'New engineering contract <img src=x> & fabrication',
  name: 'Example Contractor', topic: 'contract', url: 'https://example.org/public',
  date: '2023-02-20', signalId: anchor
};
const sample = {
  checkedAt: '2023-02-20T12:05:00+08:00', sourcesChecked: 2, totalSources: 3,
  items: [
    ...Array.from({ length: 31 }, (_, i) => ({
      ...item, title: 'Earlier announcement ' + i, topic: 'engineering',
      url: 'https://example.org/' + i, date: '2023-01-' + String(i + 1).padStart(2, '0'),
      signalId: undefined
    })),
    { ...item, date: '2023-02-21', url: 'javascript:void(0)' },
    { ...item, date: '2023-02-21', status: 'draft' },
    item
  ]
};

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  try {
    const baseURL = 'https://preview.invalid';
    const page = await browser.newPage({ baseURL, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    let feed;
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname === '/data/announcements.json') return feed(route);
      return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
    });
    const panel = page.locator('#public-announcements');
    const rows = panel.locator('.announcement-row');
    const button = panel.locator('button');
    const target = page.locator('[id="' + anchor + '"]');
    const anchorTop = () => target.evaluate(el => el.getBoundingClientRect().top);
    for (const view of ['daily', 'epc']) {
      for (const width of [320, 390, 1024, 1440]) {
        await page.setViewportSize({ width, height: 760 });
        let send;
        const ready = new Promise(resolve => { send = resolve; });
        feed = async route => { await ready; await route.fulfill({ json: sample }); };
        await page.goto('/' + view + '.html#' + anchor);
        await target.waitFor();
        const before = await anchorTop();
        send();
        await panel.waitFor();
        assert.ok(Math.abs(await anchorTop() - before) < 2, 'Late feed displaced the deep link');
        assert.equal(await panel.locator('.announcement-row:visible').count(), 1);
        assert.equal(await rows.count(), 30);
        const first = rows.first().locator('.announcement-source');
        assert.equal(await first.getAttribute('lang'), 'en');
        assert.equal(await first.getAttribute('href'), item.url);
        assert.equal(await first.textContent(), item.title);
        assert.equal(await panel.locator('img').count(), 0);
        assert.equal(await panel.locator('.announcement-brief').getAttribute('href'), 'daily.html#' + anchor);
        assert.match(await panel.innerText(), /2023-02-20 12:05 UTC\+8/);
        assert.match(await panel.innerText(), /2\/3 sources checked.*Some unavailable/);
        await button.click();
        assert.equal(await button.getAttribute('aria-expanded'), 'true');
        assert.equal(await rows.nth(1).locator('time').textContent(), '2023-01-31');
        await page.locator('#lang-toggle').click();
        assert.match(await panel.innerText(), /官方公告/);
        assert.match(await panel.innerText(), /部分来源不可用/);
        assert.equal(await first.textContent(), item.title);
        assert.equal(await button.getAttribute('aria-expanded'), 'true');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await button.click();
        await page.locator('#lang-toggle').click();
        assert.equal(await panel.locator('.announcement-row:visible').count(), 1);
      }
      feed = route => route.fulfill({ json: { ...sample, sourcesChecked: 3, items: [item] } });
      await page.goto('/' + view + '.html');
      await panel.waitFor();
      assert.ok(await button.isHidden());
      assert.doesNotMatch(await panel.innerText(), /Some unavailable/);
      await panel.locator('.announcement-brief').click();
      await page.waitForURL('**/daily.html#' + anchor);
      await target.waitFor();
      assert.ok(await anchorTop() >= 64 && await anchorTop() < 760);
      for (const unavailable of [
        route => route.abort(),
        route => route.fulfill({ status: 404 }),
        route => route.fulfill({ json: { ...sample, status: 'draft' } }),
        route => route.fulfill({ json: { ...sample, checkedAt: null } })
      ]) {
        feed = unavailable;
        await page.goto('/' + view + '.html', { waitUntil: 'networkidle' });
        assert.ok(await panel.isHidden());
        assert.ok(await target.isVisible());
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS: official announcements, bilingual views, deep links, unsafe items and offline fallback.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
