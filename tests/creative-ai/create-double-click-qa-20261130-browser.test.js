'use strict';
// QA audit, 30 Nov 2026 (DEF-353, hosted paid evaluation): double-clicking "Create the design" started the project and
// the second click opened "Review your brief" with "Confirm & create" again, asking the user to confirm a creation that
// had already started. Cause: the button is right-aligned and its shorter "Starting…" label let "See full summary" slide
// under the pointer. While a start is in progress the button keeps its width, says "Starting…", and Review your brief
// does not open.
// Readiness and the start are answered here (the start is held open while the clicks happen); no paid calls.
const test=require('node:test'),assert=require('node:assert/strict');

test('a double click on Create starts one design and never reopens Review your brief (both brands)',{timeout:180000},async()=>{
 const f=await require('./helpers/intake-preview.cjs').createPreview(),browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true}),errors=[];
 try{for(const b of f.brands){
  const product=f.products[b.id].find(p=>(p.variants||[]).length)||f.products[b.id][0];
  const id='creative-'+b.id.slice(-8)+'-0000-4000-8000-000000000353',starts=[];let release;const held=new Promise(r=>release=r);
  const page=await browser.newPage({viewport:{width:1366,height:900}});page.on('pageerror',e=>errors.push(e.message));
  // Product photos are not part of this check (their saved media may be absent from a checkout).
  await page.route(u=>/\/creative-ai\/api\/brands\/[^/]+\/products\/[^/]+\/[^/]+\/(preview|original)$/.test(u.pathname),r=>r.fulfill({status:404,json:{error:'Not found'}}));
  await page.route('**/api/studio/preflight',r=>r.fulfill({json:{token:'qa-token-353',cost:{message:'About ₹30 for this design (estimate).'},summary:{assets:1},blocked:[]}}));
  await page.route('**/api/studio/generate',async r=>{starts.push(r.request().postDataJSON());await held;await r.fulfill({status:202,json:{id}});});
  await page.route('**/creative-ai/api/jobs**',r=>{const p=new URL(r.request().url()).pathname;if(p.endsWith('/jobs'))return r.fulfill({json:[]});if(p.endsWith('/edits'))return r.fulfill({json:[]});
   return r.fulfill({json:{id,brandId:b.id,status:'queued',createdAt:'2026-11-30T10:00:00Z',updatedAt:'2026-11-30T10:00:00Z',intake:{brandId:b.id,productName:product.name,campaignName:product.name,brief:'Double click test'},placements:[{id:'square',name:'Instagram Post',dimensions:{width:1080,height:1080}}],results:[]}});});
  await page.goto(f.url+'?brand='+b.id);await page.waitForSelector('#homeBrief,.creation-hero');
  await page.evaluate(([brandId,p])=>{const d=StudioModel.startAssetDraft(brandId,['instagram-post']);d.intakeVersion=2;Object.assign(d,{brief:'Double click test',objective:'Awareness',messageType:'Benefit',focus:'product',productId:p.id,productName:p.name,variant:p.variant,rtbs:'Breathable comfort'});StudioModel.storage(localStorage).save(d);location.hash='brief/'+d.id;},[b.id,{id:product.id,name:product.name,variant:String(product.variants?.[0]?.id||'')}]);
  await page.locator('#briefForm').waitFor();
  await page.waitForFunction(()=>/Paid AI generation starts/.test(document.querySelector('#briefInlineEstimate')?.textContent||''));
  const create=page.locator('[data-action=brief-create]');assert.match(await create.innerText(),/Create the design/);
  // The left part of the button: there the shorter "Starting…" label used to slide "See full summary" under the pointer.
  const box=await create.boundingBox(),x=box.x+12,y=box.y+box.height/2;
  await page.mouse.dblclick(x,y);
  await page.waitForTimeout(800);
  const label=b.id.slice(-6);
  assert.equal(await page.getByRole('heading',{name:'Review your brief'}).count(),0,label+': Review your brief did not open again');
  assert.equal(await page.getByRole('button',{name:/Confirm & create/}).count(),0,label+': no second Confirm & create');
  assert.equal(starts.length,1,label+': one start request');
  const now=page.locator('[data-action=brief-create]');
  if(await now.count()){assert.match(await now.innerText(),/Starting…/,label+': the button says Starting…');assert.equal(await now.isDisabled(),true,label);}
  // A further click anywhere on the footer while starting is ignored too.
  await page.mouse.click(x,y);await page.waitForTimeout(300);
  assert.equal(await page.getByRole('heading',{name:'Review your brief'}).count(),0,label+': a third click is ignored');
  release();await page.waitForFunction(id=>location.hash==='#project/'+id,id);
  assert.equal(starts.length,1);
  await page.close();
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(r=>f.server.close(r));}
});
