'use strict';
// QA audit, 30 Nov 2026 (DEF-355, hosted paid evaluation): "Resume interrupted work" restarted paid work in one click with
// no estimate, although the panel said "review the estimate before confirming". Now Resume shows a confirmation first:
// the server's estimate when it sends one, otherwise a plain sentence that this is paid work whose cost is not known in
// advance; nothing is sent until "Confirm and resume". The panel no longer promises an estimate it may not have.
// Every Studio request is answered here; both brands; no paid calls.
const test=require('node:test'),assert=require('node:assert/strict');

test('Resume interrupted work asks for confirmation and states the cost honestly (both brands)',{timeout:180000},async()=>{
 const f=await require('./helpers/intake-preview.cjs').createPreview(),browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true}),errors=[];
 try{for(const b of f.brands)for(const cost of [null,{message:'About ₹14 more for the unfinished steps (estimate).'}]){
  const id='creative-'+b.id.slice(-8)+'-0000-4000-8000-00000000035'+(cost?1:0),posts=[];
  const job={id,brandId:b.id,status:'failed',error:'Planning could not prepare artwork: The provider could not complete this agent response. Saved work is preserved.',createdAt:'2026-11-30T10:00:00Z',updatedAt:'2026-11-30T10:05:00Z',
   intake:{brandId:b.id,campaignName:'Resume test',brief:'Exact brief',conceptRoutes:['continuity']},placements:[{id:'square',name:'Social post',dimensions:{width:1080,height:1080}}],results:[]};
  const page=await browser.newPage({viewport:{width:1366,height:900}});page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/creative-ai/api/jobs**',async r=>{const req=r.request(),p=new URL(req.url()).pathname;
   if(p.endsWith('/resume-work')){if(req.method()==='POST'){posts.push(req.postDataJSON());job.status='queued';job.error=null;return r.fulfill({status:202,json:{id,resumed:true}});}
    return r.fulfill({json:{id,brandId:b.id,canResume:true,token:'resume-token',reason:'Continue this project using its saved checkpoints. Completed assets stay saved. Unfinished paid steps may incur charges within the existing budget.',...(cost?{cost}:{})}});}
   if(p.endsWith('/jobs'))return r.fulfill({json:[job]});if(p.endsWith('/edits'))return r.fulfill({json:[]});if(p.endsWith('/'+id))return r.fulfill({json:job});return r.fulfill({status:404,json:{error:'Not found'}});});
  const label=b.id.slice(-6)+(cost?' with estimate':' no estimate');
  await page.goto(f.url+'?brand='+b.id+'#project/'+id);await page.locator('.project-recovery').waitFor();
  assert.doesNotMatch(await page.locator('.project-recovery').innerText(),/review the estimate before confirming/i,label+': the panel does not promise an estimate');
  assert.match(await page.locator('.project-recovery').innerText(),/confirm/i,label);
  await page.locator('[data-action=restart-project]').first().click();
  await page.getByRole('button',{name:'Resume interrupted work',exact:true}).click();
  await page.getByRole('button',{name:'Confirm and resume',exact:true}).waitFor({timeout:5000}).catch(()=>{});
  assert.equal(posts.length,0,label+': nothing is sent on the first click');
  const panel=await page.locator('#restartPanel').innerText();
  if(cost)assert.match(panel,/About ₹14 more/,label+': the server estimate is shown');
  else{assert.match(panel,/paid/i,label);assert.match(panel,/not known in advance/i,label+': the unknown cost is said plainly');}
  await page.getByRole('button',{name:'Confirm and resume',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('.project-recovery'),null,{timeout:8000}).catch(()=>{});
  assert.equal(posts.length,1,label+': one resume request after confirming');assert.equal(posts[0].token,'resume-token');assert.equal(posts[0].brandId,b.id);
  await page.close();
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(r=>f.server.close(r));}
});
