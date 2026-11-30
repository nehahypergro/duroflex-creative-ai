'use strict';
// QA audit, 30 Nov 2026 (DEF-183, confirmed live on 29 Nov): a member opening a teammate's project never got view-only
// mode. The page read `submittedBy`, but the project list sends the creator as `madeBy` (http.js short list and
// project-list.js bulk views) and the project view (GET /jobs/:id) sends no creator at all. So there was no "Made by …
// · view only" note, body[data-view-only] was not set, and Edit image, Retry and the other change buttons were shown
// (the server then refused them with 403).
// Here every Studio request is answered with the server's real response shapes: the short list and the bulk view carry
// `madeBy`, the single project view carries no creator. Both brands; a member, the owner and an admin. No paid calls.
const test=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp');

const POONAM={id:'user-poonam',name:'Poonam'},MEMBER={id:'user-member',name:'Test member',role:'member'},ADMIN={id:'user-admin',name:'Neha',role:'admin'};
test('a member sees a teammate\'s project view only; the owner and an admin keep their buttons (both brands, list and direct reads)',{timeout:240000},async()=>{
 const f=await require('./helpers/intake-preview.cjs').createPreview(),browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true});
 const png=await sharp({create:{width:1080,height:1350,channels:3,background:'#e9e2d6'}}).png().toBuffer();
 const errors=[];
 try{for(const b of f.brands)for(const bulk of [true,false])for(const viewer of [MEMBER,{...POONAM,role:'member'},ADMIN]){
  const id='creative-'+b.id.slice(-8)+'-0000-4000-8000-00000000000'+(bulk?1:2),file='/creative-ai/api/jobs/'+id+'/files/static-lean-x.png';
  // GET /creative-ai/api/jobs/:id (engine viewFresh): no creator field.
  const view={id,brandId:b.id,status:'partial',error:'fetch failed',createdAt:'2026-11-27T10:00:00Z',updatedAt:'2026-11-27T10:05:00Z',activeStages:[],
   intake:{brandId:b.id,campaignName:'Avalon Elite',productName:'Avalon Elite',conceptRoutes:['continuity'],leanWorkflowVersion:1},placements:[{id:'portrait',name:'Poster',dimensions:{width:1080,height:1350}}],
   results:[{route:'continuity',placementId:'portrait',imageUrl:file,width:1080,height:1350,sha256:'d'.repeat(64),originalArtwork:true,editable:false,status:'available',ready:false,qualityVerified:false,leanWorkflowVersion:1,leanConformanceVersion:1,visualReview:{status:'completed',conclusion:'clear_mismatch',checks:[{id:'logo',result:'no_mismatch'}],unverified:[],notVisuallyVerifiable:[]},correction:null}]};
  const madeBy={id:POONAM.id,name:POONAM.name};
  const page=await browser.newPage({viewport:{width:1366,height:900}});page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{window.CreativeAccount={user,storage:window.localStorage,sessionStorage:window.sessionStorage,cacheName:'qa-view-only-'+user.id};},viewer);
  await page.route('**/admin/api/**',r=>r.fulfill({json:{}}));
  await page.route('**/creative-ai/api/jobs**',async route=>{const req=route.request(),u=new URL(req.url()),p=u.pathname;
   if(req.method()!=='GET')return route.fulfill({status:403,json:{error:'Only the person who started this project can change it. You can still view and download it.'}});
   if(p==='/creative-ai/api/jobs'){
    // lib/creative-ai/runtime/project-list.js (bulk) and http.js (short list) shapes.
    if(u.searchParams.get('include')==='projects')return bulk?route.fulfill({json:{version:1,brandId:b.id,partial:true,projects:[{...view,edits:[],editLookupFailed:false,madeBy}]}}):route.fulfill({status:404,json:{error:'Not found'}});
    return route.fulfill({json:[{id,brandUrl:'https://example.test',brandId:b.id,madeBy,status:view.status,createdAt:view.createdAt,updatedAt:view.updatedAt,outputs:1,freshness:'["x",1]'}]});}
   if(p.endsWith('/edits'))return route.fulfill({json:[]});
   if(p.endsWith('/resume-work'))return route.fulfill({json:{id,brandId:b.id,canResume:false,reason:'Only interrupted work can resume.'}});
   if(p===file)return route.fulfill({body:png,contentType:'image/png'});
   if(p==='/creative-ai/api/jobs/'+id)return route.fulfill({json:view});
   return route.fulfill({status:404,json:{error:'Not found'}});});
  for(const hash of ['project/'+id,'review/'+id+'/0/0']){
   await page.goto(f.url+'?brand='+b.id+'#'+hash);
   await page.locator('.flow-title h1').waitFor();await page.waitForTimeout(300);
   const state=await page.evaluate(()=>({viewOnly:document.body.dataset.viewOnly||null,note:document.querySelector('.view-only-note')?.textContent||'',
    shown:[...document.querySelectorAll('[data-action=restart-project],[data-action=edit-image],[data-action=lean-recheck],[data-action=retry-image-checks]')].filter(el=>el.getClientRects().length&&getComputedStyle(el).display!=='none').map(el=>el.dataset.action)}));
   const label=b.id.slice(-6)+' '+(bulk?'bulk':'one-by-one')+' '+viewer.name+' '+hash.split('/')[0];
   if(viewer===MEMBER){
    assert.equal(state.viewOnly,'true',label+': view-only mode is on');
    assert.match(state.note,/Made by Poonam · view only/,label);
    assert.deepEqual(state.shown,[],label+': change buttons are hidden');
   }else{
    assert.equal(state.viewOnly,null,label+': not view only');
    assert.doesNotMatch(state.note,/view only/,label);
    if(hash.startsWith('project/'))assert.ok(state.shown.includes('restart-project'),label+': recovery stays available');
   }
  }
  // A fresh read of the project (live updates, GET /jobs/:id without a creator) keeps view-only mode.
  if(viewer===MEMBER){await page.evaluate(id=>StudioData.progress(id,new URLSearchParams(location.search).get('brand'),undefined,{force:true}),id);await page.evaluate(()=>window.dispatchEvent(new HashChangeEvent('hashchange')));await page.waitForTimeout(200);
   const p2=await page.evaluate(async([id,brandId])=>{const j=await StudioData.project(id,brandId,true);return j.madeBy?.name||j.submittedBy?.name||null;},[id,b.id]);
   assert.equal(p2,'Poonam','the creator is kept when the project is read again');}
  await page.close();
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(r=>f.server.close(r));}
});
