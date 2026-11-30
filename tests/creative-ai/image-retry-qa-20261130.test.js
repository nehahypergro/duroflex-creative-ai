'use strict';
// QA 30 Nov 2026 (group C), DEF-277: the 8 Nov rule gives a complete 429/5xx image failure one separately budgeted retry.
// But the job's image allowance is two pictures per page, and the failed request still counted, so the retry of a correction,
// a layout redraw, edge fit or an AI edit was refused with "Image call limit reached", and an original that needed its retry
// used up the page's only correction (its paid diagnosis then ran for nothing). New lean jobs pin imageRetryVersion 1: each
// complete 429/5xx failure gives its allowance back once before the next attempt, and a retry that still cannot be sent saves
// a reason that names the provider failure. Both brands; no paid calls. Failing before the fix.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const F=require('./lean-provider-fixture-qa-20261130');
const rate429=()=>F.json(429,{error:{code:'rate_limit_exceeded'}},{'retry-after':'30'});
const state=async f=>{const dir=f.store.dir(f.id),name=(await fs.readdir(dir)).find(n=>/^lean-state-/.test(n));return JSON.parse(await fs.readFile(path.join(dir,name),'utf8'));};
const layoutOnce=(n,c,cap)=>F.json(200,F.completed('resp_lr_'+n,{checks:cap.input.requirements.map(r=>({id:r.id,result:r.id==='spatial-layout'&&n===0?'clear_mismatch':'no_mismatch',evidence:'The product is cut off by the right edge',location:'right edge'}))}));
for(const brand of ['Duroflex','Sleepyhead']){
 test(brand+': a correction whose picture gets a 429 is retried once and the corrected design is used',async t=>{
  const f=await F.fixture(t,{brand,mismatch:['copy-0'],answers:{image:n=>n===1?rate429():undefined}});F.startClock();
  await f.plan();await f.generate();
  const s=await state(f),job=await f.store.read(f.id,{hydrate:false});
  assert.equal(s.correctionFailure,undefined,JSON.stringify(s.correctionFailure));assert.equal(s.selected,'candidate');
  assert.equal(f.sent.image,3,'drawing, failed correction picture, its one retry');
  assert.equal(job.budget.maxImageCalls,3,'one allowance given back for the failed request');assert.equal(Object.keys(job.budget.imageRetryAllowances).length,1);
 });
 test(brand+': an original that needed its retry still leaves the page its correction',async t=>{
  const f=await F.fixture(t,{brand,mismatch:['copy-0'],answers:{image:n=>n===0?F.plain503():undefined}});F.startClock();
  await f.plan();await f.generate();
  const s=await state(f);
  assert.equal(s.correctionFailure,undefined,JSON.stringify(s.correctionFailure));assert.equal(s.selected,'candidate');assert.equal(f.sent.image,3);
 });
 test(brand+': a layout redraw whose picture gets a 503 is retried once',async t=>{
  // The redraw is a different picture (an identical one would replay the first check's saved answer).
  const other=(await require('sharp')({create:{width:1024,height:1024,channels:3,background:'#406080'}}).png().toBuffer()).toString('base64');
  const f=await F.fixture(t,{brand,mismatch:['spatial-layout'],answers:{image:n=>n===1?F.plain503():n===2?F.json(200,{created:1,data:[{b64_json:other}],usage:F.IMAGE_USAGE}):undefined,review:layoutOnce}});F.startClock();
  await f.plan();await f.generate();
  const s=await state(f);
  assert.equal(s.correctionFailure,undefined,JSON.stringify(s.correctionFailure));assert.equal(s.decision.action,'redraw');assert.equal(s.selected,'candidate');assert.equal(f.sent.image,3);
 });
 test(brand+': when the retry fails too, the saved reason names the provider failure',async t=>{
  const f=await F.fixture(t,{brand,mismatch:['copy-0'],answers:{image:n=>n===1?rate429():n===2?F.plain503():undefined}});F.startClock();
  await f.plan();await f.generate();
  const s=await state(f),r=(await f.store.read(f.id,{hydrate:false})).results[0];
  assert.equal(s.selected,'original');assert.match(s.correctionFailure.message,/Image provider request failed \(503\)/);assert.doesNotMatch(s.correctionFailure.message,/call limit/);
  assert.match(r.correction.error,/Image provider request failed/);
 });
}
test('jobs admitted before the pin keep their allowance, but the saved reason now names the provider failure',async t=>{
 const f=await F.fixture(t,{mismatch:['copy-0'],configPatch:c=>{delete c.imageRetryVersion;},answers:{image:n=>n===1?rate429():undefined}});F.startClock();
 await f.plan();await f.generate();
 const s=await state(f);
 assert.equal(s.selected,'original');assert.equal(f.sent.image,2,'no extra picture for an older job');
 assert.match(s.correctionFailure.message,/Image provider request failed \(429\).*retry could not be sent \(Image call limit reached\)/);
});
test('the allowance is given back once per failed request, and only for a request the job reserved',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'retry-allowance-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const {JobStore}=require('../../lib/creative-ai/runtime/store'),store=new JobStore(path.join(root,'jobs'));
 const job=await store.create({brandId:'brand-sleepyhead',conceptRoutes:['continuity']},{jobTimeoutMs:600000,maxReasoningCalls:10,estimatedSpend:{maxUsd:20,reasoningUsd:1,imageUsd:2}},[{id:'a'}]);
 const budget=require('../../lib/creative-ai/runtime/image-retry-allowance').wrap(store,job.id,store.budget(job.id)),key='a'.repeat(64);
 await assert.rejects(budget.imageRetry(key,{status:503}),/reserved request/);
 await budget.reserve('image',key);await budget.imageRetry(key,{status:503});await budget.imageRetry(key,{status:503});
 const j=await store.read(job.id,{hydrate:false});assert.equal(j.budget.maxImageCalls,3);assert.equal(j.budget.imageRetryAllowances[key].status,503);
});
// AI edits: each Send is a child job allowed exactly one picture (lean-edits.js). Its 429 retry now gets its own allowance.
for(const brandId of ['brand-duroflex','brand-sleepyhead'])test(brandId+': an AI edit (one-picture allowance) whose picture gets a 429 is retried once',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'edit-retry-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const policy=require('../../lib/creative-ai/runtime/lean-policy'),{JobStore}=require('../../lib/creative-ai/runtime/store'),{OpenAIProvider}=require('../../lib/creative-ai/runtime/provider'),sharp=require('sharp');
 const base=require('../../lib/creative-ai/runtime/config').loadConfig(path.join(root,'none')),intake={brandId,leanWorkflowVersion:1,conceptRoutes:['continuity']};
 const config={...policy.configure({...base,apiKey:'sk-qa-stub-not-a-real-key',imageInputTransport:'multipart',distributed:null},intake),jobTimeoutMs:1200000,estimatedSpend:{maxUsd:10,reasoningUsd:1,imageUsd:1}};
 const store=new JobStore(path.join(root,'jobs')),job=await store.create(intake,config,[{id:'square'}]);await store.update(job.id,j=>{j.budget.maxImageCalls=1;j.status='running';return j;});
 const png=await sharp({create:{width:64,height:64,channels:3,background:'#888888'}}).png().toBuffer();let n=0;const offline=global.fetch;
 global.fetch=async(input,options)=>{const url=new URL(typeof input==='string'?input:input.url);if(url.hostname!=='api.openai.com')return offline(input,options);return n++===0?rate429():F.json(200,{created:1,data:[{b64_json:png.toString('base64')}],usage:F.IMAGE_USAGE});};t.after(()=>{global.fetch=offline;});
 const provider=new OpenAIProvider(config);provider.sleep=async()=>{};
 const budget=require('../../lib/creative-ai/runtime/image-retry-allowance').wrap(store,job.id,store.budget(job.id));
 const out=await provider.generate({prompt:'Make the wall soft blue',attachments:[{assetId:'creative-edit-anchor',imageData:'data:image/png;base64,'+png.toString('base64')}],quality:'medium',model:'gpt-image-2',size:'1024x1024',requestKey:'b'.repeat(64)},budget);
 assert.match(out.imageData,/^data:image\/png;base64,/);assert.equal(n,2,'the edit and its one retry');
 const j=await store.read(job.id,{hydrate:false});assert.equal(j.budget.imageCalls,2);assert.equal(j.budget.maxImageCalls,2);
 assert.match(require('node:fs').readFileSync(require.resolve('../../lib/creative-ai/runtime/lean-edits'),'utf8'),/image-retry-allowance'\)\.wrap\(store,childId/,'AI edits use the allowance');
});
