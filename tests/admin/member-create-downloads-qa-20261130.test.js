'use strict';
// QA fixes 30 Nov 2026 (group B), DEF-005 / DEF-136 / DEF-222 / DEF-116.
// Before: a member could create a job through the raw POST /creative-ai/api/jobs route, skipping Check brief, the
// estimate and the readiness token, with fields the Studio never sends (clientVisibility "internal", experiment flags,
// another brand's reference image links). And a teammate's downloads (complete set, print proof, edited version) are
// POST requests, so a view-only member got 403 "… You can still view and download it."
const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const {start,BRANDS}=require('./helpers/qa-20261130-server.cjs');
let s;
const OWNER={id:null,name:'Bob',username:'bob',role:'member',extra:'kept'};
before(async()=>{s=await start();OWNER.id=s.users.bob.id;for(const [id,brandId] of [['creative-qa-b-bob',BRANDS.duroflex],['creative-qa-b-bob-sh',BRANDS.sleepyhead]])await s.app.runtime.store.save(id,'job.json',{id,intake:{brandId},submittedBy:OWNER,createdAt:'2026-11-30T00:00:00Z',status:'finished',results:[]});});
after(()=>s?.close());
const jobsOnDisk=async()=>(await s.app.runtime.store.list({metadataOnly:true})).map(j=>j.id).sort();

test('DEF-005: members cannot create through the raw job route; the Studio brief path stays open',async()=>{
 const beforeIds=await jobsOnDisk();
 for(const brandId of Object.values(BRANDS)){
  const r=await s.request('/creative-ai/api/jobs',{method:'POST',body:{brandId,brandUrl:'https://example.com/',researchId:'research-x',brief:'Raw brief',placementIds:['custom:studio-social-square'],clientVisibility:'internal'}}),body=await r.json();
  assert.equal(r.status,403,JSON.stringify(body));assert.match(body.error,/Check brief/);
 }
 assert.deepEqual(await jobsOnDisk(),beforeIds,'nothing was created');
 // The Studio's own create path is unchanged: preflight is reachable and generate still needs the readiness token.
 const pre=await s.request('/creative-ai/api/studio/preflight',{method:'POST',body:{draft:{}}});assert.notEqual(pre.status,403,await pre.text());
 const gen=await s.request('/creative-ai/api/studio/generate',{method:'POST',body:{draft:{brandId:BRANDS.duroflex},token:'missing'}});assert.equal(gen.status,400);assert.equal((await gen.json()).error,'Run the readiness check first.');
});

test('DEF-136 / DEF-222: the raw route refuses experiment, internal and unknown intake fields before anything runs',async()=>{
 const beforeIds=await jobsOnDisk();
 const base={brandId:BRANDS.duroflex,brandUrl:'https://www.duroflexworld.com/',researchId:'research-x',brief:'Raw brief',placementIds:['custom:studio-social-square']};
 for(const [field,value] of [['rawArtworkExperimentVersion',2],['textLayerExperimentVersion',1],['clientVisibility','internal'],['synthetic',true],['submittedBy',{id:'someone'}],['referenceImages',[{url:'https://www.mysleepyhead.com/cdn/shop/files/x.jpg'}]],['studioReadinessToken','a'.repeat(64)]]){
  for(const as of ['admin','alice']){const r=await s.request('/creative-ai/api/jobs',{as,method:'POST',body:{...base,[field]:value}}),body=await r.json();
   if(as==='alice'){assert.equal(r.status,403,field);continue;}
   assert.equal(r.status,400,field+' '+JSON.stringify(body));assert.match(body.error,new RegExp(field),field+': the refusal names the field');}
 }
 assert.deepEqual(await jobsOnDisk(),beforeIds,'nothing was created');
});

test('DEF-116: a view-only teammate can download the complete set, print proof and edited version without changing the project',async()=>{
 const P=require('../../lib/creative-ai/runtime/delivery-packages'),R=require('../../lib/creative-ai/runtime/print-proof-rebuild'),original={package:P.create,proof:R.create};
 // Stand-ins for the real builders: they save a derived file record the same way (store.update), so the test proves
 // the owner's record survives a teammate's download. The real builders need saved artwork this fixture does not have.
 P.create=async(runtime,id,data)=>{if(data.kind!=='static')throw Error('unexpected kind');await runtime.store.update(id,j=>{j.deliveryPackages??=[];j.deliveryPackages.push({id:'delivery-qa'});return j;});return {status:'handoff-prepared',downloadUrl:'/creative-ai/api/jobs/'+id+'/files/delivery-qa.zip'};};
 R.create=async(runtime,id)=>{await runtime.store.update(id,j=>{j.printProofs??=[];j.printProofs.push({id:'proof-qa'});return j;});return {downloadUrl:'/creative-ai/api/jobs/'+id+'/files/print-proof-qa.pdf'};};
 try{
  for(const id of ['creative-qa-b-bob','creative-qa-b-bob-sh']){
   const pack=await s.request('/creative-ai/api/jobs/'+id+'/delivery-packages',{method:'POST',body:{kind:'static',brandName:'Duroflex',assets:[]}});assert.equal(pack.status,201,await pack.clone().text());
   const proof=await s.request('/creative-ai/api/jobs/'+id+'/print-proofs/rebuild',{method:'POST',body:{brandName:'Duroflex',route:'continuity',formatId:'a4'}});assert.equal(proof.status,201,await proof.clone().text());
   // The edited-version export renders the saved layer document; this project has none, so it is a plain 404, not 403.
   const edit=await s.request('/creative-ai/api/jobs/'+id+'/editable/continuity/hero/export',{method:'POST',body:{format:'png',revision:1}});assert.equal(edit.status,404,await edit.clone().text());
   const saved=await s.app.runtime.store.readSaved(id);assert.deepEqual(saved.submittedBy,OWNER,'the owner\'s record is saved whole, not the viewer\'s trimmed copy');assert.equal(saved.status,'finished');
   // Only downloads: building a native or email package, and every change, stays with the owner.
   const native=await s.request('/creative-ai/api/jobs/'+id+'/delivery-packages',{method:'POST',body:{kind:'native',brandName:'Duroflex',assets:[]}});assert.equal(native.status,403);
   for(const p of ['retry-checks','resume-work','ai-edits','selected-version','campaign-pack','editable/continuity/hero','editable/continuity/hero/shares','creative-feedback']){const r=await s.request('/creative-ai/api/jobs/'+id+'/'+p,{method:'POST',body:{}});assert.ok([403,404].includes(r.status),p+' '+r.status);}
  }
 }finally{P.create=original.package;R.create=original.proof;}
});
