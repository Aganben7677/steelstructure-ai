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
    console.log('PASS: homepage to thread, private queue, moderator release, public URL, reply, privacy, removal from sitemap.');
  } finally {
    if(browser)await browser.close();
    server.close();
    if(child.exitCode===null){child.kill();await once(child,'close');}
    fs.rmSync(dir,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1});
