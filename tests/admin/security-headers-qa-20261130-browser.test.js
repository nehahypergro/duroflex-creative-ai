'use strict';
// QA fixes 30 Nov 2026 (group B), DEF-017: the new page policy (scripts only from this site, inline page scripts only by
// their exact hash) must not break any page. Each page is opened in a real browser through the signed-in Studio and
// must run its scripts with no policy violation. Before the fix the pages had no policy at all.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const {start,PASSWORD}=require('./helpers/qa-20261130-server.cjs');
let s,browser;
before(async()=>{s=await start({copy:['docs/placements']});browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true});});
after(async()=>{await browser?.close();await s?.close();});
const brands=[{id:'brand-qa-duroflex',name:'Duroflex',brandUrl:'https://www.duroflexworld.com/'},{id:'brand-qa-sleepyhead',name:'Sleepyhead',brandUrl:'https://mysleepyhead.com/'}];
async function open(who,p,ready,{mock}={}){
 const context=await browser.newContext(),page=await context.newPage(),problems=[];
 page.on('console',m=>{if(/Content Security Policy|Refused to (?:execute|load|apply|evaluate|connect|frame)/i.test(m.text()))problems.push(m.text());});page.on('pageerror',e=>problems.push('page error: '+e.message));
 await page.addInitScript(()=>{window.__violations=[];document.addEventListener('securitypolicyviolation',e=>window.__violations.push(e.violatedDirective+' '+e.blockedURI));});
 if(mock)await mock(page);
 await page.request.post(s.base+'/admin/api/login',{headers:{Origin:s.base},data:{username:who,password:PASSWORD}});
 const response=await page.goto(s.base+p);await page.waitForFunction(ready,null,{timeout:20000});await page.waitForTimeout(500);
 const csp=response.headers()['content-security-policy'],violations=await page.evaluate(()=>window.__violations);await context.close();
 return {csp,violations,problems};
}
test('DEF-017: Studio, the old brief page, the placement guide, the test tracker and the console all run under the new policy',{timeout:120000},async()=>{
 // The Studio with two brands (the fixture workspace has no saved brands, so the list is supplied to the page).
 const studioMock=async page=>{await page.route(url=>url.pathname==='/creative-ai/api/brands',r=>r.fulfill({json:brands}));await page.route(url=>url.pathname==='/creative-ai/api/jobs',r=>r.fulfill({json:[]}));await page.route(url=>/\/creative-ai\/api\/brands\/brand-qa-[a-z]+\/(products|assets)$/.test(url.pathname),r=>r.fulfill({json:[]}));};
 const pages=[
  ['alice','/creative-ai/studio.html',()=>!document.querySelector('.workspace-loader')&&!!window.StudioModel&&!!window.lottie&&/Duroflex|Sleepyhead/.test(document.body.innerText),{mock:studioMock}],
  ['admin','/creative-ai',()=>!!window.EditableCanvas&&/BRAND WORKSPACES/i.test(document.body.innerText)],
  ['admin','/creative-ai/placement-guide',()=>document.querySelector('#count')?.textContent.trim().length>0&&document.querySelector('#results')?.children.length>0],
  ['admin','/creative-ai/test-tracker.html',()=>/TEST LAB/i.test(document.body.innerText)],
  ['admin','/admin',()=>/Updated/.test(document.querySelector('#freshness')?.textContent||'')]
 ];
 for(const [who,p,ready,options] of pages){
  const r=await open(who,p,ready,options);
  assert.ok(r.csp,p+': the page has a policy');assert.match(r.csp,/script-src 'self'/,p);
  assert.deepEqual(r.violations,[],p+': no policy violation');assert.deepEqual(r.problems,[],p+': no refused script or style');
 }
});
