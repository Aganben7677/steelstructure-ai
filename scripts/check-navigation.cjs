const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { createPreview } = require('./preview.cjs');
const latest = require('../data/briefs/latest.json');

const root = path.resolve(__dirname, '..');
const files = fs.readdirSync(root).filter(name => name.endsWith('.html') && fs.readFileSync(path.join(root, name), 'utf8').includes('<nav'));
const server = createPreview();

(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port + '/';
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage({ locale: 'zh-CN', colorScheme: 'light', reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Exercise the fallback while keeping this check independent of external map services.
    await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    await page.goto(origin + 'daily.html');
    if (latest.format === 'industry-v1') {
      await page.waitForSelector('#latest-brief .industry-edition');
      assert.equal(await page.locator('#edition-date').getAttribute('datetime'), latest.date);
      const first = page.locator('.industry-edition .brief-item').first();
      const id = await first.getAttribute('id');
      const item = latest.sections.flatMap(section => section.items).find(item => item.signalId === id);
      assert.equal(await first.locator('h2').innerText(), item.translations.zh.headline);
    } else {
      assert.equal(await page.locator('.brief-hero h2').innerText(), latest.translations.zh.title);
    }
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
    await page.click('#lang-toggle');
    await page.click('#theme-toggle');
    await page.click('.nav-links a[href="index.html"]');
    await page.waitForURL(origin + 'index.html');
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.ok(await page.locator('html.dark').count());

    for (const file of files) {
      await page.setViewportSize({width: 1101, height: 800});
      await page.goto(origin + file);
      assert.equal(await page.locator('.nav-links li').count(), 9, file);
      assert.equal(await page.locator('.nav-links a[href="community.html"]').count(), 1);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en', file);
      assert.equal(await page.locator('#search-input').count(), 1, file);
      const originalTitle = await page.title();
      for (const lang of ['en', 'zh']) {
        if (lang === 'zh') await page.click('#lang-toggle');
        assert.equal(await page.locator('html').getAttribute('lang'), lang === 'en' ? 'en' : 'zh-CN', file);
        assert.equal(await page.locator('.nav-links a').first().innerText(), lang === 'en' ? 'Home' : '首页', file);
        const unknown = await page.evaluate(() => [...document.querySelectorAll('[data-i18n],[data-label]')].map(el => el.dataset.i18n || el.dataset.label).filter(key => !i18n.en[key] || !i18n.zh[key]));
        assert.deepEqual(unknown, [], file);
        const order = await page.evaluate(() => {
          const els = [...document.querySelectorAll('.logo, .nav-links a, .nav-actions button')].map(el => el.getBoundingClientRect()).filter(r => r.width);
          return els.every((rect, i) => rect.right <= innerWidth && (!i || els[i - 1].right <= rect.left + 1));
        });
        assert.ok(order, file + ' desktop menu overlaps');
      }
      assert.notEqual(await page.title(), originalTitle, file);
      await page.setViewportSize({width: 320, height: 568});
      await page.click('#hamburger');
      assert.ok(await page.locator('.nav-links').isVisible(), file);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#hamburger').getAttribute('aria-expanded'), 'false');
      await page.click('#search-btn');
      await page.fill('#search-input', 'welding');
      const match = page.locator('#search-results a').first();
      assert.equal(await match.getAttribute('href'), 'knowledge.html#welding', file);
      assert.match(await match.textContent(), /焊接/);
      await page.keyboard.press('Escape');
      assert.ok(!(await page.locator('dialog').isVisible()), file);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, file);
      if (file.endsWith('-map.html')) {
        const count = page.locator('#result-count');
        const initial = await count.innerText();
        assert.match(initial, /\d+ \/ \d+/);
        await page.locator('.category-header').first().click();
        await page.click('[data-map-apply]');
        const filtered = await count.innerText();
        assert.notEqual(filtered, initial);
        await page.click('#lang-toggle');
        assert.deepEqual((await count.innerText()).match(/\d+/g), filtered.match(/\d+/g));
        await page.click('[data-map-reset]');
        assert.deepEqual((await count.innerText()).match(/\d+/g), initial.match(/\d+/g));
      } else {
        await page.click('#lang-toggle');
      }
      assert.equal(await page.title(), originalTitle, file);
    }

    await page.goto(origin);
    await page.keyboard.press('Control+k');
    await page.fill('#search-input', '焊接');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#welding[open]');
    await page.goto(origin);
    const target = page.locator('.home-daily-card h3 a').first();
    const headline = await target.innerText();
    await target.click();
    await page.waitForURL(origin + 'daily.html#*');
    const id = new URL(page.url()).hash.slice(1);
    const article = page.locator('.brief-item[id="' + id + '"]');
    assert.equal(await article.locator('h2, h3').innerText(), headline);
    const { y } = await article.boundingBox();
    const nav = await page.locator('nav').boundingBox();
    assert.ok(y >= nav.y + nav.height - 1 && y < nav.y + nav.height + 55,
      'Selected headline should be just below navigation at ' + y);
    assert.deepEqual(errors, []);
    console.log('PASS: ' + files.length + ' pages, language and theme persistence, mobile menus, keyboard search, offline maps and direct brief links.');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
