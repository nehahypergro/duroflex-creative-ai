'use strict';
// QA audit, 30 Nov 2026 (DEF-311, isolated run TC-LEG-EXP-003): on a lean design whose Edit with AI version is in use,
// Download options → Version "Original generated image" returned the edited picture, named "…_Edited.png". The page
// downloaded the result it was showing (r.imageUrl), which for lean designs is the AI-edit version in use. The original
// is the "original" entry of the design's saved versions (GET …/ai-edits, the list the editor already reads).
// Here both pictures are different solid colours; the download must carry the original's exact bytes and be named
// "…_Original". Both brands; every request is answered here; no paid calls.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),sharp=require('sharp');

test('"Original generated image" downloads the original, not the AI-edited version in use (both brands)',{timeout:180000},async()=>{
 const f=await require('./helpers/intake-preview.cjs').createPreview(),browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true}),errors=[];
 const original=await sharp({create:{width:1080,height:1350,channels:3,background:'#d9c7a7'}}).png().toBuffer(),edited=await sharp({create:{width:1080,height:1350,channels:3,background:'#2a4b7c'}}).png().toBuffer();
 try{for(const b of f.brands){
  const id='creative-'+b.id.slice(-8)+'-0000-4000-8000-000000000311',vid='creative-'+b.id.slice(-8)+'-1111-4000-8000-000000000311';
  const originalUrl='/creative-ai/api/jobs/'+id+'/files/static-lean-original.png',editedUrl='/creative-ai/api/jobs/'+id+'/versions/'+vid+'/files/static-ai-edit-x.png';
  // GET /jobs/:id for a lean design with an AI edit in use (engine viewFresh → refinements.effective): the edit's file.
  const job={id,brandId:b.id,status:'finished',createdAt:'2026-11-09T10:00:00Z',updatedAt:'2026-11-09T10:05:00Z',activeStages:[],
   intake:{brandId:b.id,campaignName:'Posture Perfect',productName:'Posture Perfect',conceptRoutes:['continuity'],leanWorkflowVersion:1},placements:[{id:'story',name:'Story',dimensions:{width:1080,height:1350}}],
   results:[{route:'continuity',placementId:'story',imageUrl:editedUrl,versionId:vid,width:1080,height:1350,sha256:'e'.repeat(64),originalArtwork:true,ready:true,qualityVerified:false,leanWorkflowVersion:1,visualReview:{status:'completed',checks:[{id:'logo',result:'no_mismatch'}]}}]};
  const versions={jobId:id,brandId:b.id,route:'continuity',placementId:'story',activeVersionId:vid,versions:[{id:'original',label:'Original',status:'finished',result:{imageUrl:originalUrl,width:1080,height:1350,sha256:'a'.repeat(64),ready:true,qualityVerified:true,check:'checked'}},{id:vid,status:'finished',result:{imageUrl:editedUrl,width:1080,height:1350}}]};
  const page=await browser.newPage({viewport:{width:1366,height:900},acceptDownloads:true});page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/creative-ai/api/jobs**',r=>{const u=new URL(r.request().url()),p=u.pathname;
   if(p==='/creative-ai/api/jobs')return r.fulfill({json:[job]});if(p.endsWith('/edits'))return r.fulfill({json:[]});
   if(p.endsWith('/ai-edits')){assert.equal(u.searchParams.get('brandId'),b.id);assert.equal(u.searchParams.get('placementId'),'story');return r.fulfill({json:versions});}
   if(p===originalUrl)return r.fulfill({body:original,contentType:'image/png'});if(p===editedUrl)return r.fulfill({body:edited,contentType:'image/png'});
   if(p==='/creative-ai/api/jobs/'+id)return r.fulfill({json:job});return r.fulfill({status:404,json:{error:'Not found'}});});
  await page.goto(f.url+'?brand='+b.id+'#download/'+id+'/0/0');await page.locator('#downloadVersion').waitFor({state:'attached'});
  const label=b.id.slice(-6);
  for(const [version,bytes,name] of [['original',original,/_Original\.png$/],['latest',edited,/_Edited\.png$/]]){
   await page.evaluate(()=>document.querySelector('.download-options').open=true);
   await page.locator('#downloadVersion').selectOption(version);await page.locator('#downloadFormat').selectOption('original');
   const [download]=await Promise.all([page.waitForEvent('download',{timeout:15000}),page.locator('[data-action=download-file]').first().click()]);
   const got=await fs.readFile(await download.path());
   assert.ok(got.equals(bytes),label+' '+version+': the downloaded bytes are the '+(version==='original'?'original':'edited version in use'));
   assert.match(download.suggestedFilename(),name,label+' '+version+': '+download.suggestedFilename());
   if(version==='original')assert.match(await page.locator('#downloadStatus').innerText(),/original generated image/i);
  }
  await page.close();
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(r=>f.server.close(r));}
});
