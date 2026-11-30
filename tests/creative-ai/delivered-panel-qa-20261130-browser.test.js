'use strict';
// QA audit, 30 Nov 2026, the brief panel beside a design (page side):
// DEF-357: the one-line ask cut "Instagram post for the Duropedic Airboost 6.8 mattress." at "Airboost 6.".
// DEF-112 / DEF-113: "Did it deliver?" said Delivered everywhere on a design whose only failed check was the brand logo
// rule (hosted creative-26825463).
// DEF-054: a review made where the server had no text reader (visualReview.textReader.available === false, recorded by
// the engine for new lean reviews, which also lists the skipped text checks as "unable to verify") says "Text not measured
// on this server"; a review without the field shows nothing new.
// The job view answers here carry visualReview exactly as the lean workflow saves it. Both brands; no paid calls.
const test=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp');

test('the brief panel keeps "Airboost 6.8", shows the failed logo rule and says when text was not measured (both brands)',{timeout:180000},async()=>{
 const f=await require('./helpers/intake-preview.cjs').createPreview(),browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true}),errors=[];
 const png=await sharp({create:{width:1080,height:1350,channels:3,background:'#e9e2d6'}}).png().toBuffer();
 try{for(const b of f.brands)for(const reader of [{available:false,reason:'no-text-reader',skipped:['text-size','copy-spelling','story-safe-zone']},undefined]){
  const id='creative-'+b.id.slice(-8)+'-0000-4000-8000-00000000005'+(reader?4:5),file='/creative-ai/api/jobs/'+id+'/files/static-lean-x.png';
  const brief='Instagram post for the Duropedic Airboost 6.8 mattress. Show the layers in a calm bedroom.';
  const job={id,brandId:b.id,status:'finished',createdAt:'2026-11-29T10:00:00Z',updatedAt:'2026-11-29T10:05:00Z',activeStages:[],
   intake:{brandId:b.id,campaignName:'Airboost post',productName:'Duropedic Airboost 6.8',brief,conceptRoutes:['continuity'],leanWorkflowVersion:1},briefSummary:{brief,productName:'Duropedic Airboost 6.8',objective:'Awareness'},
   placements:[{id:'portrait',name:'Instagram post',dimensions:{width:1080,height:1350}}],
   results:[{route:'continuity',placementId:'portrait',imageUrl:file,width:1080,height:1350,sha256:'d'.repeat(64),originalArtwork:true,ready:false,qualityVerified:false,leanWorkflowVersion:1,
    visualReview:{status:'completed',conclusion:'clear_mismatch',checks:[{id:'copy-0',name:'headline',result:'no_mismatch'},{id:'campaign-copy',name:'Campaign copy',result:'no_mismatch'},{id:'product',name:'Product',result:'no_mismatch'},{id:'logo',name:'Logo',result:'no_mismatch'},{id:'physical-realism',name:'Looks real',result:'no_mismatch'},{id:'layout',name:'Layout',result:'no_mismatch'},{id:'brand-req-logo-integrity',name:'Brand requirement',result:'clear_mismatch',evidence:'The logo is recoloured in white on the headboard.'},...(reader?reader.skipped.map(id=>({id,name:'Text check',result:'unable_to_verify'})):[])],unverified:[],notVisuallyVerifiable:[],...(reader?{textReader:reader}:{})}}]};
  const page=await browser.newPage({viewport:{width:1366,height:900}});page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/creative-ai/api/jobs**',r=>{const p=new URL(r.request().url()).pathname;if(p==='/creative-ai/api/jobs')return r.fulfill({json:[job]});if(p.endsWith('/edits'))return r.fulfill({json:[]});if(p===file)return r.fulfill({body:png,contentType:'image/png'});if(p==='/creative-ai/api/jobs/'+id)return r.fulfill({json:job});return r.fulfill({status:404,json:{error:'Not found'}});});
  await page.goto(f.url+'?brand='+b.id+'#review/'+id+'/0/0');await page.locator('.review-brief-summary').waitFor();
  const label=b.id.slice(-6)+(reader?' no reader':' older review');
  assert.equal(await page.locator('.brief-ask').innerText(),'Instagram post for the Duropedic Airboost 6.8 mattress.',label+': the ask keeps the model number');
  const rows=await page.locator('.brief-delivered li').allInnerTexts();
  const logo=rows.find(t=>/^.?\s*Logo/.test(t.replace(/^[✓!?–]\s*/,'')));
  assert.ok(logo&&/Check/.test(logo)&&/recoloured/.test(logo),label+': the Logo row shows the failed brand logo rule: '+JSON.stringify(rows));
  if(reader){assert.ok(rows.some(t=>/Readable text/.test(t)&&/Text not measured on this server/.test(t)),label+': the text was not measured: '+JSON.stringify(rows));
   // The engine also lists the skipped text checks as "unable to verify" (group C): they do not make Words "Not sure".
   assert.ok(rows.some(t=>/Words/.test(t)&&/Delivered/.test(t)),label+': '+JSON.stringify(rows));}
  else assert.ok(!rows.some(t=>/not measured/i.test(t)),label+': older reviews show nothing new');
  await page.close();
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(r=>f.server.close(r));}
});
