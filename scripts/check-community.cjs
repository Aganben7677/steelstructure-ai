// Intercept every request. No server, real posts or moderation credentials needed.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const baseURL = 'https://preview.invalid';
const api = '/api/community/threads';
const sample = { id: 22, title: 'Review of bolt groups', category: 'question', author: 'Tester',
  body: '<img src=x onerror=alert(1)>', createdAt: '2026-01-01T00:00:00Z', replyCount: 1 };
const reply = { ...sample, id: 23, body: 'Example reply for automated tests' };
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage({ baseURL, locale: 'en-US' });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.copied = value; } } });
    });
    page.setDefaultTimeout(4500);
    const errors = [], submissions = [];
    let empty = true, reject = false, params;
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== baseURL) return route.abort();
      if (!url.pathname.startsWith(api)) return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
      if (request.method() === 'POST') {
        submissions.push({ path: url.pathname, data: request.postDataJSON() });
        return reject ? route.fulfill({ status: 429, json: { error: 'RATE_LIMITED' } }) :
          route.fulfill({ status: 202, json: { status: 'pending', id: 24 } });
      }
      if (url.pathname === api + '/22') return route.fulfill({ json: { thread: sample, replies: [reply] } });
      if (url.pathname !== api) return route.fulfill({ status: 404, json: { error: 'NOT_FOUND' } });
      params = Object.fromEntries(url.searchParams);
      const number = Number(params.page);
      return route.fulfill({ json: { page: number, pageSize: 1, total: empty ? 0 : 2,
        items: empty ? [] : [{ ...sample, id: number === 2 ? 21 : 22 }] } });
    });
    const fit = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const editor = page.locator('#thread-editor');
    const field = name => editor.locator('[name="' + name + '"]');
    const send = editor.locator('button[type=submit]');
    const fill = async () => {
      await field('body').fill('What is the appropriate steel grade?');
      await field('author').fill('Tester');
      await field('consent').check();
    };
    const toggle = () => page.click('#lang-toggle');
    for (const width of [320, 390, 1024, 1440]) {
      await page.setViewportSize({ width, height: 760 });
      await page.goto('/community.html');
      await page.locator('.thread-templates').waitFor();
      assert.equal(await page.locator('.thread-templates a').count(), 4);
      assert.equal(await page.locator('.thread-card').count(), 0);
      assert.ok(await page.evaluate(() => document.querySelector('h1').getBoundingClientRect().top >=
        document.querySelector('nav').getBoundingClientRect().bottom));
      assert.ok(await page.locator('#thread-categories button').evaluateAll(nodes =>
        nodes.every(node => node.scrollWidth <= node.clientWidth + 1)));
      await fit();
      await page.click('.thread-templates a[href="#new-question"]');
      await editor.waitFor();
      assert.equal(await field('category').inputValue(), 'question');
      await field('title').fill('Steel grade selection');
      await fill();
      await toggle();
      await fit();
      assert.equal(await field('title').inputValue(), 'Steel grade selection');
      assert.ok(await field('consent').isChecked());
      await page.click('#theme-toggle');
      await toggle();
      await fit();
    }
    await field('body').fill('Email on public thread test@example.org');
    await send.click();
    assert.equal(submissions.length, 0);
    assert.match(await page.innerText('#editor-error'), /contact details/);
    await fill();
    await field('contact').fill('private@example.org');
    reject = true;
    await send.click();
    await page.getByText(/Too many requests/).waitFor();
    reject = false;
    await send.click();
    await page.getByText(/Post received/).waitFor();
    assert.equal(submissions.at(-1).path, api);
    assert.equal(submissions.at(-1).data.consent, true);
    assert.equal(submissions.at(-1).data.website, '');
    assert.equal(submissions.at(-1).data.contact, 'private@example.org');
    assert.equal(await page.locator('.thread-card').count(), 0);
    empty = false;
    await page.fill('#thread-query', 'steel');
    await page.click('#thread-categories button:nth-child(4)');
    await page.locator('.preview').waitFor();
    assert.equal(params.category, 'question');
    assert.equal(params.q, 'steel');
    assert.equal(await page.locator('.thread-card img').count(), 0);
    await page.click('.thread-pager button:last-child');
    await page.locator('a[href="#thread-21"]').waitFor();
    assert.equal(params.page, '2');
    await page.click('#thread-reset');
    await page.click('a[href="#thread-22"]');
    await page.locator('.reply').waitFor();
    assert.match(await page.innerText('.reply'), /Example reply/);
    await page.getByRole('button', { name: 'Copy link' }).click();
    assert.equal(await page.evaluate(() => window.copied), baseURL + '/community/thread/22');
    await page.getByRole('button', { name: 'Reply', exact: true }).click();
    await fill();
    await toggle();
    await send.click();
    await page.getByText(/回复已提交/).waitFor();
    const last = submissions.at(-1);
    assert.equal(last.path, api + '/22/replies');
    assert.ok(!('title' in last.data || 'category' in last.data));
    assert.equal(await page.locator('.reply').count(), 1);
    await page.goto('/community.html#thread-22');
    await page.locator('.detail').waitFor();
    await page.setViewportSize({ width: 320, height: 760 });
    await fit();
    await page.goto('/community.html#thread-404');
    await page.getByText('该帖子暂时不可用。').waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: community templates, responsive views, bilingual drafts, moderation, filters, pagination and replies.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
