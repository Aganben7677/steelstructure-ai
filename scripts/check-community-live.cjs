// Real browser + Python + private, temporary SQLite. Never writes to the public website.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {once} = require('node:events');
const {execFileSync,spawn} = require('node:child_process');
const {chromium} = require('playwright');
const {createPreview} = require('./preview.cjs');

(async()=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'steel-community-integration-'));
  const api = 22000 + Math.floor(Math.random()*5000);
  const server = createPreview(api);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const baseURL = 'http://127.0.0.1:'+server.address().port;
  const env = {...process.env, STEEL_COMMUNITY_DIR:dir,STEEL_COMMUNITY_ORIGINS:baseURL,STEEL_COMMUNITY_PORT:String(api)};
  const python=process.env.STEEL_PREVIEW_PYTHON || 'python3';
  const cmd = ['-B','-X','utf8',path.resolve(__dirname,'../community/server.py')];
  const review = (action,id)=>JSON.parse(execFileSync(python,[...cmd,'review',action,String(id)],{env,encoding:'utf8',windowsHide:true}));
  const child=spawn(python,cmd,{env,windowsHide:true,stdio:'inherit'});
  let browser;
  try {
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    const page=await browser.newPage({baseURL,locale:'en-US',viewport:{width:390,height:844}});
    page.setDefaultTimeout(5000);
    for (let i=0;i<25;i++) {
      const res=await fetch(baseURL+'/api/community/health');
      if (res.ok) break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const form=page.locator('#thread-editor');
    const fill=async body=>{
      await form.locator('[name=author]').fill('Local test');
      await form.locator('[name=contact]').fill('qa@example.org');
      await form.locator('[name=body]').fill(body);
      await form.locator('[name=consent]').check();
      const [r]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'),form.locator('button[type=submit]').click()]);
      assert.equal(r.status(),202);
      const reply=await r.json();
      assert.equal(reply.status,'pending');
      return reply.id;
    };
    // Select Chinese on Home before navigating, so the editor must use the
    // saved preference on its initial render (before any in-page toggle).
    const entryPoints = [
      ['resource', '找资源', 'Find materials', '材质牌号', '材质与规格', 'Grade and dimensions'],
      ['service', '找服务', 'Find services', '深化设计', '服务范围', 'Scope and deliverables'],
      ['question', '技术问答', 'Technical Q&A', '适用规范', '规范及工况', 'Applicable code'],
      ['demand', '发布需求', 'Post a requirement', '工程包范围', '工程包及数量', 'Work package']
    ];
    const selected = form.locator('[name=category]');
    const title = form.locator('[name=title]');
    const body = form.locator('[name=body]');
    for (const [key,zh,en,tip,hint,englishHint] of entryPoints) {
      await page.goto('/');
      assert.equal(await page.locator('html').getAttribute('lang'),'en');
      await page.click('#lang-toggle');
      await page.locator('.community-actions a[href="community.html#new-'+key+'"]').click();
      await form.waitFor();
      assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');
      assert.equal(await form.locator('#editor-title').innerText(),'发布新帖');
      assert.equal(await selected.inputValue(),key);
      assert.equal(await selected.locator('option:checked').textContent(),zh);
      assert.ok((await form.locator('#editor-tip').innerText()).includes(tip),key);
      assert.ok((await body.getAttribute('placeholder')).includes(hint),key);
      const draftTitle = '回归测试草稿 '+key;
      const draftBody = '本地测试正文，切换语言时保留。'+key;
      await title.fill(draftTitle);
      await body.fill(draftBody);
      await page.click('#lang-toggle');
      assert.equal(await page.locator('html').getAttribute('lang'),'en');
      assert.equal(await form.locator('#editor-title').innerText(),'New post');
      assert.equal(await selected.inputValue(),key);
      assert.equal(await selected.locator('option:checked').textContent(),en);
      assert.match(await form.locator('#editor-tip').innerText(),/^[A-Za-z]/);
      assert.ok((await body.getAttribute('placeholder')).includes(englishHint),key);
      assert.equal(await title.inputValue(),draftTitle);
      assert.equal(await body.inputValue(),draftBody);
    }
    await page.goto('/');
    await page.locator('.community-actions a[href$="new-question"]').click();
    await form.locator('[name=title]').fill('Local pipeline test');
    const id=await fill('Question for the local test fixture only.');
    const post=baseURL+'/community/thread/'+id;
    assert.equal((await fetch(post)).status,404);
    assert.equal(review('approve',id).status,'approved');
    await page.goto(post);
    assert.equal(await page.locator('h1').textContent(),'Local pipeline test');
    assert.ok(!(await page.content()).includes('qa@example.org'));
    await page.locator('.reply').click();
    await page.getByRole('button',{name:'Reply',exact:true}).click();
    const reply=await fill('Local fixture reply in moderation.');
    assert.ok(!(await (await fetch(post)).text()).includes('fixture reply'));
    review('approve',reply);
    const html=await (await fetch(post)).text();
    assert.ok(html.includes('fixture reply') && !html.includes('qa@example.org'));
    const sitemap=async()=>await (await fetch(baseURL+'/community/sitemap.xml')).text();
    assert.ok((await sitemap()).includes('/community/thread/'+id));
    review('hide',id);
    assert.equal((await fetch(post)).status,404);
    assert.ok(!(await sitemap()).includes('/community/thread/'+id));
    console.log('PASS: four bilingual homepage entry points and draft retention, private queue, moderator release, public URL, reply, privacy, removal from sitemap.');
  } finally {
    if(browser)await browser.close();
    server.close();
    if(child.exitCode===null){child.kill();await once(child,'close');}
    fs.rmSync(dir,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1});
