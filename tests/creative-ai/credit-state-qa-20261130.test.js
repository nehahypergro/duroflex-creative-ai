'use strict';
// QA 30 Nov 2026 (group C), DEF-359 (S2): on the hosted Studio (29 Nov) the shared AI account ran out of credits. The first
// project said "Provider credits are exhausted"; the next 28 were still accepted by Check brief and Create and each failed
// within a minute with "The provider could not complete this agent response" (docs/qa/evidence/paid-20261130/runner-state.json).
// (a) Why: those planner requests were accepted by the background queue and then came back with status "failed" and the
//     error code insufficient_quota inside the response; only HTTP error answers were classified as credits exhausted.
// (b) Any credits-exhausted refusal is now recorded once for the whole workspace (account-credit-state.js), expiring after
//     15 minutes. (c) Readiness (studio-generation prepare) refuses to start new work while it is active, with a plain sentence.
// Both brands share one account; no paid calls. Failing before the fix.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const F=require('./lean-provider-fixture-qa-20261130');
const QUOTA={code:'insufficient_quota',type:'insufficient_quota',message:'You exceeded your current quota, please check your plan and billing details.'};
const failedLater=()=>({planning:(n,c)=>F.json(200,{id:'resp_quota_'+n,status:'queued',output:[]}),retrieve:c=>F.json(200,{id:c.path.split('/')[3],status:'failed',error:QUOTA,output:[]})});
async function tempRoot(t){const r=await fs.mkdtemp(path.join(os.tmpdir(),'credit-state-'));t.after(()=>fs.rm(r,{recursive:true,force:true}));return r;}
for(const brand of ['Duroflex','Sleepyhead'])test(brand+': a queued planner request that fails for lack of credits says the credits are exhausted',async t=>{
 const f=await F.fixture(t,{brand,answers:failedLater()});F.startClock();
 let error=null;try{await f.plan();}catch(e){error=e;await f.runtime.recordFailure(f.id,e);}
 const job=await f.store.read(f.id,{hydrate:false});
 assert.match(job.error,/credits are exhausted/,'not "The provider could not complete this agent response"');
 assert.equal(job.providerBlock?.code,'PROVIDER_CREDITS_EXHAUSTED','further requests for this project are stopped');
 assert.equal(f.sent.planning,1,'nothing is resent');
});
test('the account state is recorded once, read by any brand, cleared, and expires after 15 minutes',async t=>{
 const root=await tempRoot(t),state=require('../../lib/creative-ai/runtime/account-credit-state'),t0=Date.parse('2026-11-29T21:20:00Z');
 assert.equal(await state.read(root),null);
 const first=await state.record(root,{code:'insufficient_quota'},{now:t0});assert.equal(first.code,'insufficient_quota');assert.equal(first.at,'2026-11-29T21:20:00.000Z');
 const again=await state.record(root,{code:'billing_hard_limit_reached'},{now:t0+5*60e3});assert.equal(again.at,first.at,'recorded once; later refusals do not extend it');
 assert.equal((await state.read(root,{now:t0+14*60e3}))?.code,'insufficient_quota');
 assert.equal(await state.read(root,{now:t0+15*60e3}),null,'expires by itself');
 const saved=JSON.parse(await fs.readFile(path.join(root,'output/creative-ai/provider-credit-state.json'),'utf8'));assert.deepEqual(Object.keys(saved).sort(),['at','code','version']);
 assert.deepEqual((await fs.readdir(path.join(root,'output/creative-ai'))).filter(n=>/\.tmp$/.test(n)),[]);
 await state.record(root,{code:'insufficient_quota'});assert.ok(await state.read(root));await state.clear(root);assert.equal(await state.read(root),null);
 assert.match(state.message({until:'2026-11-29T16:05:00.000Z'}),/^AI credits have run out\. Nothing was charged for this design\. Ask an admin to top up the AI account, then try again after 21:35 IST\.$/);
});
test('a credits-exhausted refusal seen by the brand-scoped provider records the account state',async t=>{
 const root=await tempRoot(t),{BrandScopedProvider}=require('../../lib/creative-ai/runtime/brand-isolation'),stop=require('../../lib/creative-ai/runtime/provider-credit-stop');
 const inner={reason:async()=>{throw stop.error('insufficient_quota');},generate:async()=>{throw stop.error();}};
 const scoped=new BrandScopedProvider(inner,{dir:id=>path.join(root,'output/creative-ai/brands',id)});
 await assert.rejects(scoped.reason({},{}),/credits are exhausted/);
 const s=await require('../../lib/creative-ai/runtime/account-credit-state').read(root);assert.equal(s?.code,'insufficient_quota');
});
test('readiness refuses to start while credits are exhausted, in plain words, and not after they are cleared',async t=>{
 const root=await tempRoot(t),state=require('../../lib/creative-ai/runtime/account-credit-state'),{prepare}=require('../../lib/creative-ai/runtime/studio-generation');
 await state.record(root,{code:'insufficient_quota'});
 for(const d of [{outputs:[{id:'a'}]},{outputs:[{id:'a'},{id:'b'}]}]){
  const e=await prepare({root},d).then(()=>null,e=>e);
  assert.match(e?.message,/^AI credits have run out\. Nothing was charged for this design\. Ask an admin to top up the AI account, then try again after \d\d:\d\d IST\.$/);assert.equal(e.status,422);
  assert.equal(require('../../public/creative-ai/canvas-model.js').clientError(Object.assign(Error(e.message),{status:e.status}),'readiness'),e.message,'the page shows the sentence as written');
 }
 await state.clear(root);
 const after=await prepare({root},{outputs:[{id:'a'}]}).then(()=>null,e=>e);
 assert.doesNotMatch(String(after?.message),/AI credits/);
});
