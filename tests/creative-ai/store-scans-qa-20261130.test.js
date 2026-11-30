'use strict';
// QA fixes, 30 Nov 2026 (group D: project store and scans). Each test failed before the fix.
// - DEF-156: one empty or truncated job.json made every Create fail for every user in both brands (the duplicate
//   check at creation stopped on the SyntaxError). Now the project is left out of lists and scans, listed for
//   admins, logged once, and its file is never changed.
// - DEF-147: one saved job without createdAt broke the project list sort, the cost snapshot and the Studio's startup
//   (startup reconciliation lists projects sorted by createdAt).
// - DEF-161 / DEF-098: the store's own scans (estimate at every Check brief, the duplicate check at every Create, the
//   periodic reconciliation) parsed every job.json each time and held every full job at once (~200 MB on the
//   404-project copy). They now use a small saved-file index that re-reads a project only when its file changes,
//   built from the saved files (readSaved), so a member's own request still sees teammates' projects (27 Nov rule).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {JobStore}=require('../../lib/creative-ai/runtime/store');
const BRANDS=[['Duroflex','brand-1923d633-e03e-44cc-84b2-bbfb5c152710'],['Sleepyhead','brand-3a5870df-d114-43eb-ba02-e5d8c3c729de']];
const config={maxReasoningCalls:1,jobTimeoutMs:1000};
const tmp=prefix=>fs.mkdtemp(path.join(os.tmpdir(),prefix));
// Saved projects live under output/creative-ai/jobs (the store's saves require that namespace).
const jobsRoot=async prefix=>{const base=await tmp(prefix),root=path.join(base,'output/creative-ai/jobs');await fs.mkdir(root,{recursive:true});return {base,root};};
const id=n=>'creative-qa'+String(n).padStart(4,'0')+'-0000-4000-8000-000000000000';
async function save(root,jobId,value){await fs.mkdir(path.join(root,jobId),{recursive:true});await fs.writeFile(path.join(root,jobId,'job.json'),typeof value==='string'?value:JSON.stringify(value));}
const quiet=async fn=>{const original=console.error,lines=[];console.error=(...a)=>lines.push(a.join(' '));try{return {value:await fn(),lines};}finally{console.error=original;}};

for(const [brand,brandId] of BRANDS)test(brand+': one empty or truncated job.json never blocks Create, lists or scans, is listed for admins and is left unchanged (DEF-156)',async()=>{
 const {base,root}=await jobsRoot('qa-unreadable-');
 try{
  await save(root,id(1),{id:id(1),createdAt:'2026-11-29T00:00:00.000Z',status:'finished',intake:{brandId,requestKey:'qa-good-key-0001'},results:[]});
  await save(root,id(2),'');
  const truncated=JSON.stringify({id:id(3),createdAt:'2026-11-29T01:00:00.000Z',status:'finished',intake:{brandId}}).slice(0,40);await save(root,id(3),truncated);
  const store=new JobStore(root);
  const {value:job,lines}=await quiet(()=>store.create({brandId,brandUrl:'https://example.com',brief:'QA brief',conceptRoutes:['continuity'],requestKey:'qa-new-key-'+brand.toLowerCase()},config,[]));
  assert.match(job.id,/^creative-/);assert.equal(job.intake.requestKey,'qa-new-key-'+brand.toLowerCase());
  // The same request is still recognised, and an existing project's request is still found.
  const again=await quiet(()=>store.create({brandId,brandUrl:'https://example.com',brief:'QA brief',conceptRoutes:['continuity'],requestKey:'qa-new-key-'+brand.toLowerCase()},config,[]));assert.equal(again.value.id,job.id);assert.equal(again.value.reused,true);
  assert.deepEqual(await store.findRequest('qa-good-key-0001'),{id:id(1)});
  const listed=(await quiet(()=>store.list({metadataOnly:true}))).value.map(j=>j.id);assert.deepEqual(listed.sort(),[id(1),job.id].sort());
  assert.deepEqual((await quiet(()=>store.list())).value.map(j=>j.id).sort(),[id(1),job.id].sort());
  // Listed for admins and logged once each, in plain words, without the file's path.
  const bad=await store.unreadable();assert.deepEqual(bad.map(b=>b.id).sort(),[id(2),id(3)]);
  assert.ok(bad.every(b=>/could not be read/.test(b.reason)&&Number.isFinite(b.size)),JSON.stringify(bad));
  assert.equal(lines.filter(l=>l.includes(id(2))).length,1);assert.equal(lines.filter(l=>l.includes(id(3))).length,1);assert.ok(!lines.some(l=>l.includes(root)),'no internal paths in the log');
  // Never deleted or rewritten.
  assert.equal(await fs.readFile(path.join(root,id(2),'job.json'),'utf8'),'');assert.equal(await fs.readFile(path.join(root,id(3),'job.json'),'utf8'),truncated);
  // Once repaired, the project is read again and leaves the admin list.
  await new Promise(r=>setTimeout(r,10));await save(root,id(2),{id:id(2),createdAt:'2026-11-29T02:00:00.000Z',status:'failed',intake:{brandId}});
  assert.ok((await quiet(()=>store.list({metadataOnly:true}))).value.some(j=>j.id===id(2)));assert.deepEqual((await store.unreadable()).map(b=>b.id),[id(3)]);
 }finally{await fs.rm(base,{recursive:true,force:true});}
});

for(const [brand,brandId] of BRANDS)test(brand+': a saved job without createdAt sorts last and never stops lists, startup reconciliation or startup recovery (DEF-147)',async()=>{
 const {base,root}=await jobsRoot('qa-created-');
 try{
  await save(root,id(1),{id:id(1),createdAt:'2026-11-28T00:00:00.000Z',status:'finished',intake:{brandId}});
  await save(root,id(2),{id:id(2),status:'queued',intake:{brandId},budget:{deadline:Date.now()+60000,receipts:[]}});
  await save(root,id(3),{id:id(3),createdAt:'2026-11-29T00:00:00.000Z',status:'finished',intake:{brandId}});
  const store=new JobStore(root);
  assert.deepEqual((await store.list({metadataOnly:true})).map(j=>j.id),[id(3),id(1),id(2)]);
  assert.deepEqual((await store.list()).map(j=>j.id),[id(3),id(1),id(2)]);
  const report=await require('../../lib/creative-ai/runtime/background-maintenance').reconcileStartup({store,active:new Map(),pending:[]});
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.interrupted.map(r=>r.id),[id(2)],'the queued job left by an ended process is still marked interrupted');
  const recovered=await require('../../lib/creative-ai/runtime/resume-work').recoverStartup({store,schedule(){}},{schedule:false});assert.deepEqual(recovered.errors,[]);
 }finally{await fs.rm(base,{recursive:true,force:true});}
});

test('the store\'s scans keep small records and re-read a project only when its file changes (DEF-161, DEF-098)',async()=>{
 const {base,root}=await jobsRoot('qa-index-'),[,brandId]=BRANDS[0];
 try{
  for(let n=1;n<=12;n++)await save(root,id(n),{id:id(n),createdAt:'2026-11-'+String(10+n).padStart(2,'0')+'T00:00:00.000Z',status:'finished',intake:{brandId,requestKey:'qa-key-'+String(n).padStart(4,'0'),brandKnowledge:'k'.repeat(50000),customProfiles:['p'.repeat(20000)]},
   treatmentKnowledge:'t'.repeat(200000),brandStyleMemory:{guide:'s'.repeat(100000)},submittedBrief:{brief:'b'.repeat(20000)},results:[{route:'continuity',placementId:'hero',imageUrl:'/x.png'}],selection:[{id:'hero',description:{id:'hero',dimensions:{width:1080,height:1080},rules:'r'.repeat(30000)}}],
   runtimeConfig:{roleModels:{'lean-planning':{model:'gpt-6.1-sol'}}},budget:{reasoningCalls:1,imageCalls:1,receipts:[{kind:'image',model:'gpt-image-2',requestKey:'a'.repeat(64),recordedAt:'2026-11-20T00:00:00.000Z',usage:{input_tokens:10,input_tokens_details:{text_tokens:10,image_tokens:0},output_tokens:10},pricing:{models:{'gpt-image-2':{textInput:5,imageInput:8,imageOutput:30}}},optimisation:{notes:'o'.repeat(20000)}}],requestStates:{}}});
  const store=new JobStore(root);let reads=0;const readSaved=store.readSaved.bind(store);store.readSaved=async(...a)=>{reads++;return readSaved(...a);};
  const first=await store.list({metadataOnly:true});assert.equal(first.length,12);assert.equal(reads,12);
  const one=first[0];for(const k of ['treatmentKnowledge','brandStyleMemory','submittedBrief'])assert.ok(!(k in one),k+' is not kept');assert.ok(!('brandKnowledge' in one.intake));
  assert.ok(JSON.stringify(one).length<10000,'record size '+JSON.stringify(one).length);
  assert.equal(one.intake.requestKey,'qa-key-0012');assert.deepEqual(one.selection[0].description.dimensions,{width:1080,height:1080});assert.equal(one.budget.receipts[0].pricing.models['gpt-image-2'].imageOutput,30,'what the estimate prices stays');
  reads=0;await store.list({metadataOnly:true});assert.equal(await store.findRequest('qa-key-0003').then(r=>r.id),id(3));assert.equal(await store.findRequest('missing-key-0001'),null);assert.equal(reads,0,'nothing re-read while unchanged');
  // Records handed out are copies: a caller changing one cannot change the next answer.
  first[0].status='changed';assert.equal((await store.list({metadataOnly:true}))[0].status,'finished');
  await new Promise(r=>setTimeout(r,10));const j=JSON.parse(await fs.readFile(path.join(root,id(5),'job.json'),'utf8'));j.status='failed';await save(root,id(5),j);
  reads=0;assert.equal((await store.list({metadataOnly:true})).find(x=>x.id===id(5)).status,'failed');assert.equal(reads,1);
  // A project saved after the index was built is found by the duplicate check at once.
  await save(root,id(20),{id:id(20),createdAt:'2026-11-30T00:00:00.000Z',status:'queued',intake:{brandId,requestKey:'qa-key-late'}});assert.deepEqual(await store.findRequest('qa-key-late'),{id:id(20)});
  await fs.rm(path.join(root,id(6)),{recursive:true});assert.ok(!(await store.list({metadataOnly:true})).some(x=>x.id===id(6)));
  // Callers that need whole projects read them one batch at a time instead of holding them all.
  let active=0,peak=0,seen=0;await store.each(async job=>{active++;peak=Math.max(peak,active);seen++;if(job.id!==id(20))assert.equal(job.treatmentKnowledge.length,200000,'whole projects');await new Promise(r=>setTimeout(r,3));active--;});assert.equal(seen,12);assert.ok(peak<=8,'peak '+peak);
 }finally{await fs.rm(base,{recursive:true,force:true});}
});

for(const [brand,brandId] of BRANDS)test(brand+': estimates reuse the index and still see teammates\' runs inside a member\'s own request (DEF-098, 27 Nov rule)',async()=>{
 const root=await tmp('qa-estimate-'),jobs=path.join(root,'output/creative-ai/jobs');
 try{
  await fs.mkdir(path.join(root,'output/cost-tracking'),{recursive:true});await fs.writeFile(path.join(root,'output/cost-tracking/currency.json'),JSON.stringify({displayCurrency:'INR',usdToInr:84,rateDate:'2026-10-09',source:'https://www.rbi.org.in/'}));
  const owner={id:'u-owner',name:'Owner',username:'owner'},member={id:'u-member',name:'Member',username:'member',role:'member'};
  const run=(n,by)=>({id:id(n),createdAt:'2026-11-2'+n+'T00:00:00.000Z',status:'finished',submittedBy:by,intake:{brandId,composedTextVersion:1,requestKey:'qa-run-'+n},selection:[{id:'hero',description:{id:'hero',dimensions:{width:1080,height:1080}}}],results:[{route:'continuity',placementId:'hero',imageUrl:'/a.png'},{route:'exploration',placementId:'hero',imageUrl:'/b.png'}],treatmentKnowledge:'t'.repeat(50000),
   budget:{reasoningCalls:1,imageCalls:2,requestStates:{},receipts:[{kind:'reasoning',model:'gpt-6-luna',requestKey:'r'.repeat(64),recordedAt:'2026-11-2'+n+'T00:01:00.000Z',usage:{input_tokens:1000,output_tokens:100}},...[1,2].map(i=>({kind:'image',model:'gpt-image-2',requestKey:String(i).repeat(64),recordedAt:'2026-11-2'+n+'T00:02:00.000Z',usage:{input_tokens:100,input_tokens_details:{text_tokens:100,image_tokens:0},output_tokens:4000}}))]}});
  await save(jobs,id(1),run(1,owner));await save(jobs,id(2),run(2,{id:'u-teammate',name:'Teammate',username:'teammate'}));
  const store=new JobStore(jobs),runtime={root,store,config:{imageModel:'gpt-image-2',reasoningModel:'gpt-6-luna'}};
  require('../../lib/admin/studio-access').mount(runtime,{});
  let reads=0;const readSaved=store.readSaved.bind(store);store.readSaved=async(...a)=>{reads++;return readSaved(...a);};
  const {context}=require('../../lib/admin/context'),{estimateBrief}=require('../../lib/creative-ai/runtime/studio-estimate');
  const inMemberPost=fn=>context.run({actor:member},fn);
  const first=await inMemberPost(()=>estimateBrief(runtime,brandId,{width:1080,height:1080},2));
  assert.equal(first.status,'historical-estimate',JSON.stringify(first));assert.deepEqual(first.samples.map(s=>s.jobId).sort(),[id(1),id(2)],'teammates\' runs are scanned');
  assert.deepEqual(await inMemberPost(()=>store.findRequest('qa-run-2')),{id:id(2)},'the duplicate check sees teammates\' projects');
  reads=0;const second=await inMemberPost(()=>estimateBrief(runtime,brandId,{width:1080,height:1080},2));assert.deepEqual(second,first);assert.equal(reads,0,'a second Check brief re-reads nothing unchanged');
  // Opening a teammate's project from a member's own request is still refused (view-only rule unchanged).
  await assert.rejects(inMemberPost(()=>store.read(id(2))),{status:404});
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('the minute-by-minute maintenance re-reads only changed projects and re-lists only changed folders (DEF-098)',async()=>{
 const root=await tmp('qa-maintenance-'),jobs=path.join(root,'output/creative-ai/jobs');
 try{
  for(let n=1;n<=6;n++)await save(jobs,id(n),{id:id(n),createdAt:'2026-11-29T00:00:00.000Z',status:'finished',intake:{brandId:BRANDS[n%2][1]},runtimeConfig:{reasoningStore:true},budget:{requestStates:{},receipts:[]},treatmentKnowledge:'t'.repeat(10000)});
  await fs.mkdir(path.join(root,'output/creative-ai/activity',id(1)),{recursive:true});for(let i=1;i<=30;i++)await fs.writeFile(path.join(root,'output/creative-ai/activity',id(1),String(i).padStart(8,'0')+'.json'),'{}');
  const realRead=fs.readFile,realReaddir=fs.readdir;let jobReads=0,listings=0;
  fs.readFile=async(file,...a)=>{if(String(file).endsWith('job.json'))jobReads++;return realRead(file,...a);};fs.readdir=async(...a)=>{listings++;return realReaddir(...a);};
  try{
   const {sweep}=require('../../lib/creative-ai/runtime/background-maintenance'),outbox=require('../../lib/creative-ai/runtime/media-outbox'),provider={cancelReasoning:async()=>{throw Error('no provider calls');}};
   assert.deepEqual(await sweep(root,provider),{reconciled:0,unconfirmed:0,errors:0});assert.equal(jobReads,6);
   jobReads=0;listings=0;assert.deepEqual(await sweep(root,provider),{reconciled:0,unconfirmed:0,errors:0});assert.equal(jobReads,0,'unchanged projects are not re-read');assert.equal(listings,0,'unchanged folders are not re-listed');
   await outbox.resume(root);listings=0;assert.equal(await outbox.resume(root),0);assert.equal(listings,0,'the outbox scan does not re-list unchanged folders');
   await new Promise(r=>setTimeout(r,10));await save(jobs,id(2),{id:id(2),createdAt:'2026-11-29T00:00:00.000Z',status:'failed',intake:{brandId:BRANDS[0][1]},runtimeConfig:{reasoningStore:true},budget:{requestStates:{},receipts:[]}});
   jobReads=0;await sweep(root,provider);assert.equal(jobReads,1,'only the changed project is read');
  }finally{fs.readFile=realRead;fs.readdir=realReaddir;}
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
