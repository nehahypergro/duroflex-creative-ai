'use strict';
// QA fixes, 30 Nov 2026 (group D). Each test failed before the fix.
// - DEF-156: a saved project whose job.json is empty or damaged is listed for administrators in System health
//   ("Saved project files"), so it can be repaired or restored; it no longer stops Create for everyone.
// - DEF-184 (speed): the admin cost views re-parsed every child edit's job.json on every Analytics and Costs request;
//   the child lineage is now kept per file version, with the same attribution.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const BRANDS=[['Duroflex','brand-1923d633-e03e-44cc-84b2-bbfb5c152710'],['Sleepyhead','brand-3a5870df-d114-43eb-ba02-e5d8c3c729de']];
const id=n=>'creative-qa'+String(n).padStart(4,'0')+'-0000-4000-8000-000000000000';
async function save(root,rel,value){const dir=path.join(root,'output/creative-ai/jobs',rel);await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'job.json'),typeof value==='string'?value:JSON.stringify(value));}
function operations(root){
 const none={find:()=>({sort:()=>({limit:()=>({toArray:async()=>[]})})}),countDocuments:async()=>0,findOne:async()=>null};
 const requests={root,db:{collection:()=>none,command:async()=>({ok:1})},refresh:async()=>{},refreshed:Date.now(),collection:none,warning:null};
 return new (require('../../lib/admin/operations').Operations)({requests,tracking:{events:none,health:{writeFailures:0}},issues:{rows:none}});
}

for(const [brand,brandId] of BRANDS)test(brand+': System health lists saved projects that could not be read, without changing them (DEF-156)',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'qa-health-'));
 const original=console.error;console.error=()=>{};
 try{
  await save(root,id(1),{id:id(1),createdAt:'2026-11-29T00:00:00.000Z',status:'finished',intake:{brandId}});
  let check=(await operations(root).health({role:'admin'})).checks.find(c=>c.name==='Saved project files');
  assert.equal(check?.state,'ok');assert.equal(check.detail,'Every saved project file could be read.');
  await save(root,id(2),'');await save(root,id(3),'{"id":"'+id(3)+'","intake":');
  check=(await operations(root).health({role:'admin'})).checks.find(c=>c.name==='Saved project files');
  assert.equal(check.state,'attention');assert.match(check.detail,/^2 saved projects could not be read/);assert.ok(check.detail.includes(id(2))&&check.detail.includes(id(3)));
  assert.ok(!check.detail.includes(root),'no internal paths');
  assert.equal(await fs.readFile(path.join(root,'output/creative-ai/jobs',id(2),'job.json'),'utf8'),'');
  await assert.rejects(operations(root).health({role:'member'}),{status:403});
 }finally{console.error=original;await fs.rm(root,{recursive:true,force:true});}
});

for(const [brand,brandId] of BRANDS)test(brand+': cost lineage re-reads a child edit only when its file changes, with the same attribution (DEF-184)',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'qa-lineage-'));
 try{
  await save(root,id(1),{id:id(1),intake:{brandId}});
  await save(root,id(1)+'/refinements/creative-child-0001',{id:'creative-child-0001',intake:{brandId},refinement:{parentId:id(1)}});
  await save(root,id(1)+'/refinements/creative-child-0002',{id:'creative-child-0002',intake:{brandId:'brand-other'},refinement:{parentId:id(1)}});
  await save(root,id(1)+'/canvas-ai/creative-canvas-0001',{id:'creative-canvas-0001',intake:{brandId,canvasAI:{placementId:'hero'}}});
  await save(root,id(1)+'/editor-chat-ai/creative-chat-0001',{id:'creative-chat-0001',intake:{brandId},chat:{placementId:'hero',brandId,parentId:id(1)}});
  await save(root,id(1)+'/editor-chat-ai/creative-chat-0002','{');
  const {link}=require('../../lib/admin/cost-lineage'),records=()=>[{_id:id(1),brandId,analytics:{sourceIds:[id(1)]}}];
  const realRead=fs.readFile;let reads=0;fs.readFile=async(file,...a)=>{if(String(file).endsWith('job.json'))reads++;return realRead(file,...a);};
  try{
   const first=records();await link(root,first);assert.deepEqual([...first[0].analytics.sourceIds].sort(),[id(1),'creative-canvas-0001','creative-chat-0001','creative-child-0001'].sort());assert.equal(reads,5);
   reads=0;const second=records();await link(root,second);assert.deepEqual(second,first);assert.equal(reads,0,'unchanged children are not re-read');
   await new Promise(r=>setTimeout(r,10));await save(root,id(1)+'/editor-chat-ai/creative-chat-0002',{id:'creative-chat-0002',intake:{brandId},chat:{placementId:'hero',brandId}});
   reads=0;const third=records();await link(root,third);assert.ok(third[0].analytics.sourceIds.includes('creative-chat-0002'));assert.equal(reads,1);
  }finally{fs.readFile=realRead;}
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('the analytics ledger count matches the full comparison while doing one lookup per entry (DEF-184)',()=>{
 const M=require('../../lib/admin/analytics-metrics'),now=Date.parse('2026-11-30T06:00:00Z');
 const records=Array.from({length:40},(_,i)=>({_id:'job-'+i,brandId:BRANDS[i%2][1],brand:BRANDS[i%2][0],createdAt:'2026-11-2'+(i%9)+'T00:00:00Z',updatedAt:'2026-11-29T00:00:00Z',status:'finished',assetTypes:['Post'],product:'P',analytics:{...M.projectJob({id:'job-'+i,status:'finished',intake:{brandId:BRANDS[i%2][1],conceptRoutes:['continuity']},selection:[{id:'hero'}],results:[]}),sourceIds:['job-'+i,...(i%3?[]:['child-'+i])]}}));
 const entries=Array.from({length:300},(_,i)=>({id:'e'+i,sourceId:i%4===0?'gone-'+i:i%5===0?'child-'+(i%40):'job-'+(i%40),estimatedInr:1}));
 const r=M.calculate({records,costSnapshot:{entries,generatedAt:'2026-11-30T00:00:00Z'},params:new URLSearchParams('from=2026-11-01&to=2026-11-30'),now});
 const expected=entries.filter(e=>!records.some(x=>(x.analytics.sourceIds||[x._id]).includes(e.sourceId))).length;
 assert.equal(r.coverage.unattributedLedgerRecords,expected);assert.ok(expected>0&&expected<entries.length);
 const src=require('node:fs').readFileSync(path.join(__dirname,'../../lib/admin/analytics-metrics.js'),'utf8');assert.match(src,/attributed=new Set\(/);
});
