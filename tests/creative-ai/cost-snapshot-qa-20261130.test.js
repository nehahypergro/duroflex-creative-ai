'use strict';
// QA fixes, 30 Nov 2026 (group D: cost snapshot). Each test failed before the fix.
// - DEF-282: a malformed output/cost-tracking/currency.json made the whole cost snapshot throw a SyntaxError; now it
//   reads as "INR conversion is unavailable", like a missing file.
// - DEF-147: one saved job without createdAt (and a receipt without its own time) broke the whole cost snapshot.
// - DEF-184 (speed): the admin Analytics and Costs pages rebuilt the snapshot by parsing every saved job.json on every
//   request (29–69 s on the hosted site). The snapshot now keeps a small per-file cost record and re-reads a project
//   only when its file changes, with the same entries and totals.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {CostTracker}=require('../../lib/cost-tracker');
const BRANDS=[{id:'brand-1923d633-e03e-44cc-84b2-bbfb5c152710',name:'Duroflex'},{id:'brand-3a5870df-d114-43eb-ba02-e5d8c3c729de',name:'Sleepyhead'}];
const id=n=>'creative-qa'+String(n).padStart(4,'0')+'-0000-4000-8000-000000000000';
const receipt=(key,at,extra={})=>({kind:'reasoning',model:'gpt-6-luna',requestId:'resp_'+key,requestKey:key.repeat(64).slice(0,64),usage:{input_tokens:12000,output_tokens:900},...(at?{recordedAt:at}:{}),...extra});
async function workspace(){const root=await fs.mkdtemp(path.join(os.tmpdir(),'qa-costs-'));await fs.mkdir(path.join(root,'output/cost-tracking'),{recursive:true});await fs.writeFile(path.join(root,'output/cost-tracking/currency.json'),JSON.stringify({displayCurrency:'INR',usdToInr:84.5,rateDate:'2026-10-09',source:'https://www.rbi.org.in/'}));return root;}
async function job(root,collection,jobId,value){const dir=path.join(root,'output/creative-ai',collection,jobId);await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'job.json'),typeof value==='string'?value:JSON.stringify(value));}

for(const brand of BRANDS)test(brand.name+': a malformed currency.json reads as "INR conversion is unavailable" instead of failing the snapshot (DEF-282)',async()=>{
 const root=await workspace();
 try{
  await job(root,'jobs',id(1),{id:id(1),createdAt:'2026-11-29T00:00:00.000Z',status:'finished',intake:{brandId:brand.id},budget:{reasoningCalls:1,imageCalls:0,receipts:[receipt('a','2026-11-29T00:00:05.000Z')],requestStates:{}}});
  await fs.writeFile(path.join(root,'output/cost-tracking/currency.json'),'{"usdToInr": 96.6');
  const snap=await new CostTracker(root,{brands:BRANDS}).snapshot();
  assert.equal(snap.fx,null);assert.ok(snap.warnings.some(w=>/^INR conversion is unavailable/.test(w)),JSON.stringify(snap.warnings));
  assert.equal(snap.entries.length,1);assert.ok(snap.entries[0].estimatedUsd>0);assert.equal(snap.entries[0].estimatedInr,null);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

for(const brand of BRANDS)test(brand.name+': a saved job without createdAt keeps the cost snapshot working; its undated rows sort last (DEF-147)',async()=>{
 const root=await workspace();
 try{
  await job(root,'jobs',id(1),{id:id(1),createdAt:'2026-11-29T00:00:00.000Z',status:'finished',intake:{brandId:brand.id},budget:{reasoningCalls:1,imageCalls:0,receipts:[receipt('a','2026-11-29T00:00:05.000Z')],requestStates:{}}});
  await job(root,'jobs',id(2),{id:id(2),status:'running',intake:{brandId:brand.id},budget:{reasoningCalls:2,imageCalls:0,receipts:[receipt('b',null)],requestStates:{x:{kind:'reasoning',key:'c'.repeat(64)}},estimatedSpend:{reservedUsd:0.5}}});
  const snap=await new CostTracker(root,{brands:BRANDS}).snapshot();
  assert.equal(snap.entries.length,3);assert.equal(snap.entries[0].sourceId,id(1));assert.ok(snap.entries.slice(1).every(e=>e.sourceId===id(2)),'undated rows come last');
  assert.deepEqual(snap.active.map(a=>a.id),[id(2)]);assert.equal(snap.unreceiptedReservationOccurrences,1);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('the cost snapshot re-reads a saved project only when its file changes, with the same entries and totals (DEF-184)',async()=>{
 const root=await workspace();
 try{
  for(let n=1;n<=8;n++)await job(root,'jobs',id(n),{id:id(n),createdAt:'2026-11-2'+(n%9)+'T00:00:00.000Z',updatedAt:'2026-11-29T00:00:00.000Z',status:n===8?'running':'finished',stage:'planning',submittedBy:{id:'u'+n},intake:{brandId:BRANDS[n%2].id,costPurpose:n===3?'Testing':undefined,brandKnowledge:'k'.repeat(40000)},treatmentKnowledge:'t'.repeat(100000),
   budget:{reasoningCalls:2,imageCalls:1,estimatedSpend:{reservedUsd:0.25},requestStates:{[n]:{kind:'image',key:String(n).repeat(64).slice(0,64),reservedAt:'2026-11-29T00:00:00.000Z'}},receipts:[receipt(String.fromCharCode(96+n),'2026-11-29T0'+(n%9)+':00:00.000Z',{pricing:{models:{'gpt-6-luna':{input:0.2,cached:0.02,output:1}}},optimisation:{notes:'o'.repeat(5000)}})]},
   componentRepairs:n===4?{fix:{actions:['wording'],status:'finished',unit:{route:'continuity',placementId:'hero'},requestKeys:[{kind:'reasoning',key:'d'.repeat(64)}]}}:undefined});
  await job(root,'jobs/'+id(1)+'/refinements','creative-child-0001',{id:'creative-child-0001',createdAt:'2026-11-29T05:00:00.000Z',status:'finished',refinement:{parentId:id(1)},intake:{brandId:BRANDS[1].id},budget:{receipts:[{kind:'image',model:'gpt-image-2',requestKey:'e'.repeat(64),recordedAt:'2026-11-29T05:00:01.000Z',usage:{input_tokens:100,input_tokens_details:{text_tokens:100,image_tokens:0},output_tokens:2000}}]}});
  await job(root,'jobs/'+id(2)+'/editor-chat-ai','creative-chat-0001',{id:'creative-chat-0001',createdAt:'2026-11-29T06:00:00.000Z',status:'finished',chat:{parentId:id(2),route:'continuity',placementId:'hero',sourceRevision:3,plan:{ai:'copy'}},intake:{brandId:BRANDS[0].id},budget:{receipts:[receipt('s','2026-11-29T06:00:01.000Z')]}});
  await job(root,'research-sessions','research-qa-1',{id:'research-qa-1',createdAt:'2026-11-01T00:00:00.000Z',status:'finished',intake:{brandId:BRANDS[0].id},budget:{receipts:[receipt('r','2026-11-01T00:00:01.000Z')]}});
  await job(root,'jobs',id(9),'{"id":');
  await fs.writeFile(path.join(root,'output/cost-tracking/history.json'),JSON.stringify([{id:'reasoning:old',sourceId:'gone',timestamp:'2026-10-01T00:00:00.000Z',category:'Logic / LLMs',estimatedUsd:1,actualUsd:null,brandId:BRANDS[0].id,origin:'Origin unknown'}]));
  const realRead=fs.readFile;let jobReads=0,historyReads=0;fs.readFile=async(file,...a)=>{if(String(file).endsWith('job.json'))jobReads++;if(String(file).endsWith('history.json'))historyReads++;return realRead(file,...a);};
  try{
   const strip=s=>({...s,generatedAt:null});
   const first=await new CostTracker(root,{brands:BRANDS}).snapshot();
   assert.ok(first.warnings.includes('Could not read jobs/'+id(9)));assert.equal(first.entries.filter(e=>e.source==='Provider receipt').length,11);
   jobReads=0;historyReads=0;const second=await new CostTracker(root,{brands:BRANDS}).snapshot();
   assert.equal(jobReads,0,'no unchanged project is re-read');assert.equal(historyReads,0,'the saved history is not re-parsed while unchanged');
   assert.deepEqual(strip(second),strip(first));assert.ok(second.warnings.includes('Could not read jobs/'+id(9)),'the unreadable project is still reported');
   await new Promise(r=>setTimeout(r,10));const changed=JSON.parse(await realRead(path.join(root,'output/creative-ai/jobs',id(5),'job.json'),'utf8'));changed.budget.receipts.push(receipt('z','2026-11-29T09:00:00.000Z'));await job(root,'jobs',id(5),changed);
   jobReads=0;const third=await new CostTracker(root,{brands:BRANDS}).snapshot();assert.equal(jobReads,1);assert.equal(third.entries.filter(e=>e.source==='Provider receipt').length,12);
   assert.ok(third.entries.some(e=>e.requestId==='resp_z'&&e.sourceId===id(5)));
  }finally{fs.readFile=realRead;}
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
