'use strict';
// QA audit, 30 Nov 2026 (DEF-198; Neha decided on 30 Nov, Q-23: hide). "More formats (classic list)" on a campaign
// brief still offered formats the Studio cannot make: 27 video, copy, document and adapt formats ("… · separate
// workflow"), Partner creative and the planning-only retail briefs. Formats that cannot be made are not listed (18 Nov
// 2026); co-branded/partner work stays unavailable (10 Nov 2026). A format already on an older draft stays listed while
// it is selected, so it can be removed.
// DEF-199 (rename part): File actions → Rename refuses an empty or spaces-only name the same way inline rename does
// ("Enter a name of up to 160 characters."); before, it said "Enter a name." and the local draft path trimmed only there.
// Both brands; no paid calls.
const test=require('node:test'),assert=require('node:assert/strict');
const NOT_MADE=/separate workflow|Planning brief · production pending|Partner creative|Dealer \/ Partner Toolkit|Store \/ City \/ Language Versions|GT \/ COCO Catalogue Brief|Benefit film|Product reel|Email copy|Article|PR kit|Training & sales deck|SKU catalogue|Resize creative|Translate & localise|Personalised versions/;

test('the classic format list offers only formats the Studio can make (both brands)',{timeout:120000},async()=>{
 const f=await require('./helpers/intake-preview.cjs').createPreview(),browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true}),errors=[];
 try{for(const b of f.brands)for(const withVideo of [false,true]){
  const page=await browser.newPage({viewport:{width:1366,height:900}});page.on('pageerror',e=>errors.push(e.message));
  await page.goto(f.url+'?brand='+b.id);await page.waitForSelector('#homeBrief,.creation-hero');
  await page.evaluate(([id,withVideo])=>{const d=StudioModel.startAssetDraft(id,['whatsapp-image','instagram-post']);d.intakeVersion=2;d.brief='Campaign for the classic list';if(withVideo)d.outputs.push(StudioModel.output(24));StudioModel.storage(localStorage).save(d);location.hash='brief/'+d.id;},[b.id,withVideo]);
  await page.locator('#briefForm').waitFor();
  await page.locator('[data-action=add-output]').first().click();
  await page.locator('[data-action=legacy-assets]').click();await page.locator('#featureOptions .feature-option').first().waitFor();
  const text=await page.locator('#featureOptions').innerText(),label=b.id.slice(-6)+(withVideo?' with an older video format':'');
  assert.match(text,/Benefit-led post/,label+': image formats are listed');assert.match(text,/Standee/,label);
  if(!withVideo)assert.doesNotMatch(text,NOT_MADE,label+': formats that cannot be made are hidden');
  else{
   // The older draft's video format is still listed (checked) so it can be removed; nothing else that cannot be made.
   const checked=await page.locator('#featureOptions .feature-option[aria-checked=true]').allInnerTexts();
   assert.ok(checked.some(t=>/Product reel/.test(t)),label+': the selected older format stays visible');
   assert.doesNotMatch(text.replace(/Product reel[^\n]*\n?[^\n]*/,''),NOT_MADE,label);
  }
  await page.close();
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(r=>f.server.close(r));}
});

test('File actions → Rename refuses an empty or spaces-only name like inline rename, for saved projects and drafts (both brands)',{timeout:120000},async()=>{
 const f=await require('./helpers/intake-preview.cjs').createPreview(),browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true}),errors=[];
 try{for(const b of f.brands){
  const page=await browser.newPage({viewport:{width:1366,height:900}});page.on('pageerror',e=>errors.push(e.message));
  const jobId='creative-'+b.id.slice(-8)+'-0000-4000-8000-000000000007';
  const job={id:jobId,brandId:b.id,status:'failed',error:'fetch failed',createdAt:'2026-11-29T10:00:00Z',updatedAt:'2026-11-29T10:05:00Z',intake:{brandId:b.id,campaignName:'Saved rename test',brief:'Exact brief',conceptRoutes:['continuity']},placements:[{id:'square',name:'Social post',dimensions:{width:1080,height:1080}}],results:[]};
  await page.route('**/creative-ai/api/jobs**',r=>{const p=new URL(r.request().url()).pathname;if(p.endsWith('/jobs'))return r.fulfill({json:[job]});if(p.endsWith('/edits'))return r.fulfill({json:[]});if(p.endsWith('/'+jobId))return r.fulfill({json:job});return r.fulfill({status:404,json:{error:'Not found'}});});
  await page.goto(f.url+'?brand='+b.id);await page.waitForSelector('#homeBrief,.creation-hero');
  const draftId=await page.evaluate(id=>{const d=StudioModel.startAssetDraft(id,['instagram-post']);d.intakeVersion=2;d.brief='Rename test';d.name='Rename test draft';d.manualName=true;StudioModel.storage(localStorage).save(d);return d.id;},b.id);
  for(const [hash,kind] of [['project/'+jobId,'saved project'],['projects','draft']]){
   await page.evaluate(h=>location.hash=h,hash);await page.waitForSelector('[data-action=org-menu]');
   const menu=page.locator('main [data-action=org-menu]').first();
   for(const empty of ['','   ']){
    if(kind==='draft')await page.locator('[data-action=org-menu][data-org-key="project:'+draftId+'"]').first().click();else await menu.click();
    await page.locator('[role=menuitem][data-action=org-rename]:visible').first().click();
    await page.locator('#orgName').fill(empty);await page.locator('[data-action=org-apply-name]').click();
    assert.equal(await page.locator('#orgFormError').innerText(),'Enter a name of up to 160 characters.',b.id.slice(-6)+' '+kind+': "'+empty+'" is refused with the inline wording');
    assert.equal(await page.locator('#orgName').count(),1,'the form stays open');
    await page.locator('#taskPanel [data-action=close-task]').first().click();
   }
  }
  assert.equal(await page.evaluate(([brand,id])=>StudioModel.storage(localStorage).read(brand,id).name,[b.id,draftId]),'Rename test draft','the draft name is unchanged');
  assert.equal(await page.evaluate(id=>JSON.stringify(localStorage).includes('"name":""'),jobId),false,'no empty name was saved');
  await page.close();
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(r=>f.server.close(r));}
});
