'use strict';
// QA audit, 30 Nov 2026 (Neha approved the fixes).
// DEF-059: "Get help" on a failed project led members to an "Admin diagnostics" placeholder saying "This section is not
// access-controlled until account permissions are connected" with a link to the old technical app.
// DEF-060: signed-in users were told "Login is not connected … profiles do not separate or protect user data"
// (#settings/security), "This is not a signed-in account." (#settings/profile) and "Planned roles: Admin, Editor,
// Reviewer … No permissions are assigned or enforced yet" (#settings/team). Sign-in and roles exist since November.
// Now: the help page offers retry guidance and the report flow, and the settings pages describe the real account.
// Both brands, a member and an admin; no paid calls.
const test=require('node:test'),assert=require('node:assert/strict');
const FALSE=/not access-controlled|Login is not connected|not a signed-in account|do not separate or protect|Planned roles|No permissions are assigned or enforced|Open technical workspace|Admin diagnostics|Not connected yet|Connect login|future sign-in|Available when login is connected/i;

test('settings pages tell the truth about sign-in, and Get help reaches the member help and report flow (both brands)',{timeout:180000},async()=>{
 const f=await require('./helpers/intake-preview.cjs').createPreview(),browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true}),errors=[];
 try{for(const b of f.brands)for(const user of [{id:'user-member',name:'Test member',username:'test-user',role:'member'},{id:'user-admin',name:'Neha',username:'neha',role:'admin'}]){
  const id='creative-'+b.id.slice(-8)+'-0000-4000-8000-000000000009';
  const job={id,brandId:b.id,status:'failed',error:'Planning could not prepare artwork: The provider could not complete this agent response. Saved work is preserved.',createdAt:'2026-11-29T10:00:00Z',updatedAt:'2026-11-29T10:05:00Z',
   intake:{brandId:b.id,campaignName:'Help test',brief:'Exact brief',conceptRoutes:['continuity']},placements:[{id:'square',name:'Social post',dimensions:{width:1080,height:1080}}],results:[]};
  const page=await browser.newPage({viewport:{width:1366,height:900}});page.on('pageerror',e=>errors.push(e.message));
  const reports=[];
  await page.addInitScript(u=>{window.CreativeAccount={user:u,storage:window.localStorage,sessionStorage:window.sessionStorage,cacheName:'qa-help-'+u.id};window.CreativeIssues={report:s=>{window.__reports=(window.__reports||[]).concat([s]);}};},user);
  await page.route('**/admin/api/**',r=>r.fulfill({json:{}}));
  await page.route('**/creative-ai/api/jobs**',r=>{const p=new URL(r.request().url()).pathname;if(p.endsWith('/jobs'))return r.fulfill({json:[{...job,madeBy:{id:user.id,name:user.name}}]});if(p.endsWith('/edits'))return r.fulfill({json:[]});if(p.endsWith('/'+id))return r.fulfill({json:job});return r.fulfill({status:404,json:{error:'Not found'}});});
  const label=b.id.slice(-6)+' '+user.role;
  // The failed project's progress page: "Get help" opens member help, not the admin placeholder.
  await page.goto(f.url+'?brand='+b.id+'#progress/'+id);await page.locator('.progress-main h2').first().waitFor();
  const help=page.getByRole('link',{name:/Get help/});assert.equal(await help.count(),1,label+': Get help is offered');
  assert.notEqual(await help.getAttribute('href'),'#settings/diagnostics',label+': not the admin diagnostics placeholder');
  await help.click();await page.locator('.settings-panel h2').first().waitFor();
  const helpText=await page.locator('#main').innerText();
  assert.doesNotMatch(helpText,FALSE,label+' help');assert.match(helpText,/Review recovery options/,label+': retry guidance');
  await page.getByRole('button',{name:'Report a problem with this project'}).click();
  assert.deepEqual(await page.evaluate(()=>window.__reports.map(r=>r.jobId)),[id],label+': the report carries the project');
  // The old address still works and shows the same help.
  await page.goto(f.url+'?brand='+b.id+'#settings/diagnostics');await page.locator('.settings-panel h2').first().waitFor();
  assert.doesNotMatch(await page.locator('#main').innerText(),FALSE,label+' old address');
  for(const tab of ['profile','security','team','workspace']){
   await page.goto(f.url+'?brand='+b.id+'#settings/'+tab);await page.locator('.settings-panel h2').first().waitFor();
   const text=await page.locator('#main').innerText();
   assert.doesNotMatch(text,FALSE,label+' #settings/'+tab);
   if(tab==='profile'||tab==='security'){assert.match(text,new RegExp(user.name));assert.match(text,user.role==='admin'?/Administrator/:/Team member/);assert.ok(await page.locator('.settings-panel a[href^="/admin"]').count()>0,label+': the account page is linked');}
  }
  await page.close();
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(r=>f.server.close(r));}
});
