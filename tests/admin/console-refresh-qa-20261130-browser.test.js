'use strict';
// QA fixes 30 Nov 2026 (group B), DEF-184 (console part). On the hosted site the admin Overview never appeared: the
// console reloaded every 20 s, the analytics answer took 29–69 s, so each answer arrived after a newer request had
// started and was thrown away, and identical heavy requests piled up. Now the timer does not start a load while one is
// still running, and the page shows how long the current load has taken.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const {start,PASSWORD}=require('./helpers/qa-20261130-server.cjs');
let s,browser;
before(async()=>{s=await start({studio:false});browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true});});
after(async()=>{await browser?.close();await s?.close();});

test('DEF-184: a slow Overview is drawn once it answers; the 20 s refresh waits, and the wait is shown',{timeout:120000},async()=>{
 const context=await browser.newContext(),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.request.post(s.base+'/admin/api/login',{headers:{Origin:s.base},data:{username:'admin',password:PASSWORD}});
 const calls=[];let release;const held=new Promise(r=>release=r);
 await page.route('**/admin/api/analytics?**',async route=>{calls.push(Date.now());if(calls.length===1)await held;await route.continue();});
 await page.clock.install();await page.goto(s.base+'/admin');
 await page.waitForFunction(()=>document.body.dataset.adminView==='overview');for(let i=0;i<100&&!calls.length;i++)await page.waitForTimeout(50);
 assert.equal(calls.length,1,'the first Overview load started');
 await page.clock.fastForward(65000);await page.waitForTimeout(300);
 assert.equal(calls.length,1,'no new load starts while the first is still running (before: one more every 20 s)');
 assert.match(await page.locator('#loadingClock').innerText(),/Loading… 1 min 5 s|Loading… 6\d s/,'the wait is shown');
 release();await page.waitForFunction(()=>/Updated/.test(document.querySelector('#freshness')?.textContent||''));
 assert.equal(await page.locator('#loadingClock').isVisible(),false,'the wait note goes away when the view is drawn');
 // After an answer, the normal 20 s refresh resumes.
 await page.clock.fastForward(21000);for(let i=0;i<100&&calls.length<2;i++)await page.waitForTimeout(50);
 assert.equal(calls.length,2,'the refresh resumes once nothing is loading');
 assert.deepEqual(errors,[]);await context.close();
});
